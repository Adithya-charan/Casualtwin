"""The operator assistant: question understanding, routing to the right engine and grounded answers.

Pipeline: normalise the sentence -> extract entities (machines, variables, percentages, direction, equipment topic) -> score the
intent families with weighted patterns -> resolve follow-ups from the previous turn -> route to the engine that owns the answer.

Rules that cannot be bent by any wording:
* numbers, causes, costs and verdicts come only from the engines (causal graph, structural model, recommender, preventability
  analysis, sensor integrity check, Safety Guardian); the assistant formats them and never recomputes or upgrades them;
* equipment explanations are documentation (``knowledge.py``) and are labelled as such, never as machine data;
* nothing is executed; an imperative is refused with the way to ask for a prediction instead;
* when the request is ambiguous or the information is unavailable the assistant says what is missing instead of guessing.
No language model is involved: answers are deterministic templates over engine output.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from causaltwin.explain.knowledge import DISCLAIMER, TOPIC_BY_ID, Topic, find_topic
from causaltwin.explain.qa import ask_with_context
from causaltwin.simulator.spec import SPEC_BY_NAME, TARGET

KNOWN_MACHINES = ("M-01", "M-02", "M-03")
LOW_CONFIDENCE_STABILITY = 0.6

#: Which engine produced an answer, shown to the user. ``kind`` stays the fine-grained intent.
SOURCE_LABELS: dict[str, str] = {
    "causal_engine": "Causal engine (learned graph and structural model)",
    "whatif_engine": "What-if simulator (structural model prediction)",
    "recommendation_engine": "Recommendation engine",
    "preventability_engine": "Preventability analysis (counterfactual model)",
    "sensor_integrity": "Sensor integrity check",
    "safety_guardian": "Safety Guardian",
    "equipment_docs": "Equipment documentation (general knowledge, not machine data)",
    "machine_state": "Machine state (simulator)",
    "assistant": "Assistant (no engine data used)",
}

# ------------------------------------------------------------------------------------------------- normalisation
_VARIABLE_PATTERNS: tuple[tuple[str, str], ...] = (  # order matters: specific before generic, matched text is consumed
    (r"ambient(?: temp\w*)?", "ambient_temp"),
    (r"coolant pressure|pressure of (?:the )?coolant|\bpressure\b", "coolant_pressure"),
    (r"coolant flow|flow rate|\bflow\b", "coolant_flow"),
    (r"motor current|\bcurrent\b|\bamps?\b|amperage", "motor_current"),
    (r"machine load|motor load|\bworkload\b|\bload\b", "load"),
    (r"shaft speed|\brpm\b|\bspeed\b|rotation(?:al)? speed", "rpm"),
    (r"lubricant(?: level)?|lubrication|\boil\b", "lubricant_level"),
    (r"bearing wear|\bwear\b", "bearing_wear"),
    (r"acoustic(?: noise)?|\bnoise\b", "acoustic_noise"),
    (r"power draw|power consumption|\bpower\b", "power_draw"),
    (r"failure probability|failure risk|\brisk\b", TARGET),
    (r"machine temperature|\btemperature\b|\btemp\b|overheat\w*|too hot|\bhot\b|\bheating\b|\bheat\b|thermal", "temperature"),
    (r"vibration\w*|vibrat\w*|\bshak\w+", "vibration"),
)
_DOWN = r"reduc\w*|lower\w*|decreas\w*|drop\w*|cut\w*|less|fall\w*|declin\w*|\bdown\b|diminish\w*|slow\w*|decelerat\w*|minus|\bneg\b"
_UP = r"increas\w*|rais\w*|higher|\bmore\b|\bup\b|boost\w*|\bgrow\w*|rise\w*|rising|add\b|extra|accelerat\w*|\bplus\b"


def normalise(text: str) -> str:
    """Lower case, no apostrophes or punctuation (``%``, ``+``, ``-`` and digits kept), single spaces, underscores as spaces."""
    t = text.lower().replace("’", "").replace("'", "").replace("_", " ")
    t = re.sub(r"[^a-z0-9%.+\- ]", " ", t)
    t = re.sub(r"(?<![0-9])\.|\.(?![0-9])", " ", t)
    return " ".join(t.split())


@dataclass
class Entities:
    """What the sentence mentions."""

    machines: list[str] = field(default_factory=list)
    unknown_machines: list[str] = field(default_factory=list)
    variables: list[str] = field(default_factory=list)
    percent: float | None = None
    direction: int = 0  # -1 decrease, +1 increase, 0 not stated
    topic: Topic | None = None
    bare_coolant: bool = False

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form (returned to the client)."""
        return {"machines": self.machines, "variables": self.variables, "percent": self.percent,
                "direction": self.direction, "topic": self.topic.id if self.topic else None}


def extract(q: str) -> Entities:
    """Entities of a normalised question."""
    ent = Entities()
    for m in re.finditer(r"\bm[\s-]?0*(\d{1,2})\b|\bmachine\s*(?:no\.?\s*)?0*(\d{1,2})\b", q):
        n = int(m.group(1) or m.group(2))
        mid = f"M-{n:02d}"
        bucket = ent.machines if mid in KNOWN_MACHINES else ent.unknown_machines
        if mid not in bucket:
            bucket.append(mid)
    rest = q
    found: list[tuple[int, str]] = []
    for pattern, var in _VARIABLE_PATTERNS:
        for m in re.finditer(pattern, rest):
            found.append((m.start(), var))
            rest = rest[: m.start()] + " " * (m.end() - m.start()) + rest[m.end():]
    seen: set[str] = set()
    for _, var in sorted(found):
        if var not in seen:
            seen.add(var)
            ent.variables.append(var)
    ent.bare_coolant = bool(re.search(r"\bcoolant\b", q)) and not ({"coolant_pressure", "coolant_flow"} & seen) and not re.search(r"coolant system", q)
    p = re.search(r"([-+]?\d+(?:\.\d+)?)\s*(?:%|percent|per cent)", q)
    if p:
        ent.percent = abs(float(p.group(1)))
        if p.group(1).startswith("-"):
            ent.direction = -1
        elif p.group(1).startswith("+"):
            ent.direction = 1
    if ent.direction == 0:
        down = re.search(_DOWN, q)
        up = re.search(_UP, q)
        if down and (not up or down.start() < up.start()):
            ent.direction = -1
        elif up:
            ent.direction = 1
    ent.topic = find_topic(q)
    return ent


# ------------------------------------------------------------------------------------------------- classification
# (intent, regex, weight): an intent's score is the sum of the weights of its patterns that match.
_RULES: tuple[tuple[str, str, float], ...] = (
    ("root_cause", r"root cause|underlying cause|real cause|true cause|primary cause|main cause|source of (?:the )?(?:problem|failure|fault|issue)", 8),
    ("root_cause", r"\bwhy\b.*\b(?:fail\w*|about to fail|going to fail|at risk|alarm|alert)\b", 7),
    ("root_cause", r"\bwhats wrong\b|\bwhat is wrong\b|\bwhat went wrong\b|\bdiagnos\w+|\bwhats the problem\b|\bwhat is the problem\b", 6),
    ("root_cause", r"\bwhat(?:s| is| are)? (?:causing|caused|causes|driving|making)\b.*\b(?:failure|this|problem|fault|alarm)\b", 6),
    ("contributing", r"\b(?:variables?|factors?|sensors?|parameters?|signals?|causes)\b.*\b(?:contribut\w*|responsible|drive|driving)\b|\bcontribut\w*|\bfactors? (?:behind|in)\b", 8),
    ("what_if", r"\bwhat (?:happens|would happen|will happen|could happen|might happen|if)\b|\bif (?:i|we|you)\b|\bwhat about (?:increasing|reducing|lowering|raising|decreasing)\b", 7),
    ("what_if", r"\bpredict\w*\b.*\b(?:impact|effect|outcome|result|change)\b|\b(?:impact|effect|consequence)s? of (?:changing|raising|lowering|reducing|increasing|adjusting|a change)\b|\bsimulat\w+\b|\bsuppose\b|\bhypothetical\b", 7),
    ("what_if", r"\bhow (?:much|would|will|does|do) .*\b(?:change|improve|reduce|lower|affect|help)\b", 4),
    ("preventability", r"\bprevent\w*|point of no return|too late|\bwindow\b|how long (?:do we|until|before|have)|time (?:left|to act|remaining|to failure)|deadline|until when|still (?:time|possible|avoid|stop|save)|\bsalvag\w+", 7),
    ("rec_cost", r"\b(?:lowest|cheapest|least|minimum|minimal|smallest|low) (?:cost|expensive|priced|effort)\b|\bcheapest\b|least expensive|most (?:economical|cost effective)|cost effective", 8),
    ("rec_safest", r"\bsafest\b|most safe\b|least risky|safe (?:fix|option|intervention|choice)|which .*\bis safe\b", 8),
    ("robust_compare", r"standard and robust|robust\w*|\bgraph variants?\b", 8),
    ("rec_compare", r"\bcompare\b.*\b(?:fix|fixes|interventions?|options?|recommendations?|plans?|alternatives?)\b|\b(?:available|possible|different|other|all) (?:fix|fixes|interventions?|options?|recommendations?|alternatives?)\b|\balternatives?\b|\boptions\b", 7),
    ("rec_why", r"\bwhy (?:was|is|were|did|do|does|would)\b.*\b(?:recommend\w*|suggest\w*|propos\w*|advis\w*|choos\w*|chose|pick\w*)\b|\bhow (?:was|did)\b.*\brecommend\w*|\breason (?:for|behind) (?:the |this |that )?(?:recommendation|fix|intervention)|\bwhy (?:this|that) (?:fix|intervention|recommendation|change)\b", 9),
    ("rec_best", r"\brecommend\w*|\bwhat should (?:i|we) do\b|\bbest (?:fix|action|intervention|option)\b|\bhow (?:do|can|should) (?:i|we) (?:fix|solve|prevent|stop|avoid)\b|\bwhat (?:action|fix|intervention)\b|\bsuggest\w*", 6),
    ("explain_graph", r"\bgraph\b|causal (?:model|network|diagram|structure|map)|cause and effect", 6),
    ("graph_arrow", r"\b(?:arrows?|edges?|links?|lines?|lags?|strengths?|stability|thickness|numbers?|colou?rs?)\b.*\b(?:mean|means|represent\w*|show\w*|indicate\w*|stand)\b|\bwhat (?:does|do) (?:this|the|an|each|these) (?:arrow|edge|link|lag|line)s?\b|\bhow to read\b|\blegend\b", 9),
    ("graph_relationship", r"\brelationship\b|\brelated\b|\brelation\b|\bconnect\w*|\blinks?\b|\bbetween\b|\baffect\w*|\binfluenc\w*|\blead to\b|\bleads to\b|\bdrives?\b|\bdepend\w*|\bcorrelat\w*|\bimpact\b", 5),
    ("sensor_integrity", r"\bsensors?\b.*\b(?:unreliable|suspicious|suspect|faulty|wrong|lying|trust\w*|reliable|broken|drift\w*|fault|bad|inaccurate|miscalibrat\w*|off|defective|failing)\b|\b(?:unreliable|suspicious|faulty|lying|broken|inaccurate|defective) sensors?\b|\bwhich sensors?\b|\bsensor (?:integrity|health|check|truth|fault)s?\b", 8),
    ("sensor_why", r"\bwhy\b.*\b(?:suspicious|suspect\w*|unreliable|flagged|faulty|lying|questionable)\b", 10),
    ("sensor_consistent", r"\b(?:trust|believe|rely on|accurate|reliable|correct)\b.*\b(?:sensor|reading|measurement)s?\b|\bconsistent\b|\bplausible\b|\bagrees?\b.*\bsensors?\b|\btrustworthy\b|\bmake sense\b|\breading\b.*\b(?:right|correct|real|true|wrong|accurate|OK)\b|\breal change\b|\bis (?:this|the|that) reading\b", 7),
    ("guardian", r"\bguardian\b|\bsafety (?:check|review|verdict|decision|rules?|limits?|system)\b|\bapproved?\b|\bapproval\b|\bexecutable\b|\bexecute\b|human review|allowed to|permitted|\bsafe to (?:apply|execute|run|do|use)\b|\bcan (?:this|the|it|that)\b.*\b(?:applied|executed|run|done|be used)\b", 8),
    ("guardian_why", r"\b(?:reject(?:ed|s|ing)?\b(?! bin)|refus\w*|block\w*|den(?:y|ied)|disapprov\w*|turned down|not approved|human review)\b", 10),
    ("guardian_limits", r"\b(?:limits?|constraints?|bounds?|rules?|checks?)\b.*\b(?:violat\w*|exceed\w*|broken|breach\w*|fail\w*)\b|\bviolat\w+", 10),
    ("machine_compare", r"\bcompare\b.*\bmachines?\b|\bversus\b|\bvs\b|difference between .*machines?|\bcompare m[ -]?\d", 9),
    ("machine_highest", r"\bclosest to fail\w*|\bmost likely to fail\b|\bnext to fail\b|\b(?:which|what) machines?\b.*\b(?:risk\w*|worst|failing|danger\w*|critical|problem\w*|trouble|highest|most)\b|\briskiest\b|most at risk|highest risk|worst machine|\bany machines?\b.*\b(?:failing|at risk)\b|\ball machines\b", 9),
    ("machine_status", r"\bwhat (?:is|s) (?:happening|going on|up)\b|\bwhats (?:happening|going on|up)\b|\bstatus\b|\bstate of\b|\bcondition\b|\bhealth of\b|\boverview\b|\bsummary\b|\btell me about (?:machine|m[ -]?\d)", 6),
    ("machine_status", r"\bhow (?:are|is) .* doing\b|\bhow is\b|\bhows\b|\bin trouble\b|\bhealthy\b|\bokay\b|\bfine\b|\bat risk\b|\bworking\b|\brunning\b|\bbroken\b|\bfaulty\b|\balright\b", 2),
    ("robot_stopping", r"\b(?:robot|arm)\b.*\b(?:stop\w*|halt\w*|paus\w*|idle|waiting|not moving|stuck|slow\w*|stalled|freez\w*|frozen)\b|\bwhy (?:is|does|did) the (?:robot|arm)\b", 9),
    ("equipment", r"\bwhat (?:is|are|does|do)\b|\bwhats\b|\bdefine\b|\bhow (?:does|do|is|are|can)\b|\bexplain\b|\bdescribe\b|\bfunctions?\b|\bpurpose\b|\brole of\b|\btell me about\b|\bused for\b|\bmeaning of\b|\bwork\b", 3),
    ("capabilities", r"\bwhat can you\b|^help\b|\bhelp me\b|\bneed help\b|\bcan you help\b|\bwhat (?:questions|kind)\b|\bcapabilit\w+|\bhow do i use\b|\bwhat do you know\b|\bwho are you\b|^(?:hi|hello|hey|thanks|thank you)\b", 9),
)
_FAMILY = {
    "root_cause": "why", "contributing": "why", "why_variable": "why", "what_if": "what_if", "preventability": "prevent",
    "rec_cost": "rec", "rec_safest": "rec", "rec_compare": "rec", "rec_why": "rec", "rec_best": "rec", "robust_compare": "rec",
    "explain_graph": "graph", "graph_arrow": "graph", "graph_relationship": "graph",
    "sensor_integrity": "sensor", "sensor_why": "sensor", "sensor_consistent": "sensor",
    "guardian": "guardian", "guardian_why": "guardian", "guardian_limits": "guardian",
    "machine_compare": "machine", "machine_highest": "machine", "machine_status": "machine", "robot_stopping": "robot",
    "equipment": "equipment", "variable_definition": "equipment", "capabilities": "help",
}
_MIN_SCORE = 5.0
_ACTION_START = re.compile(r"^(?:please\s+)?(?:apply|execute|set|shut ?down|stop|start|restart|increase|decrease|raise|lower|reduce|turn|switch|change|run|do|fix)\b")
_FOLLOW_UP = re.compile(r"^(?:and|also|then|so|what about|how about|and what about|what of|same for|ok(?:ay)? (?:and|what)|now)\b|^(?:why|how|really|explain(?: more| further)?|more|more detail|in (?:simple|plain) (?:terms|words|language)|go on|tell me more|elaborate)\??$|^(?:and )?(?:for|with|at|by) [-+]?\d")


def score(q: str, ent: Entities) -> dict[str, float]:
    """Pattern scores per intent for a normalised question."""
    s: dict[str, float] = {}
    for intent, pattern, weight in _RULES:
        if re.search(pattern, q):
            s[intent] = s.get(intent, 0.0) + weight
    non_target = [v for v in ent.variables if v != TARGET]
    if "graph_relationship" in s:
        if len(non_target) >= 2 or (len(ent.variables) >= 2 and "explain_graph" not in s):
            s["graph_relationship"] += 4  # two variables and a relation word: a relationship question
        elif "explain_graph" not in s and "what_if" not in s:
            s.pop("graph_relationship")
    if re.search(r"\bwhy\b|\bwhat(?:s| is)? (?:causing|causes|caused|driving|making|makes)\b|\bcause of\b|\breason (?:for|behind)\b|\bhow come\b", q) and non_target and not any(
        k in s for k in ("rec_why", "guardian_why", "sensor_why", "robot_stopping")
    ):
        s["why_variable"] = s.get("why_variable", 0.0) + 8
        s.pop("root_cause", None) if not re.search(r"root cause|underlying cause", q) else None
    if ent.topic is not None:
        s["equipment"] = s.get("equipment", 0.0) + (4 if "equipment" in s else 1.5)
        for k in ("what_if", "explain_graph", "graph_relationship", "machine_status", "preventability"):
            if k in s and not ent.variables:
                s[k] *= 0.5
    elif non_target and "equipment" in s and not any(k != "equipment" and s[k] >= _MIN_SCORE for k in s):
        s["variable_definition"] = s.pop("equipment") + 3
    elif "equipment" in s:
        s.pop("equipment")  # a bare question word without a topic is not an equipment question
    if ent.percent is not None and "what_if" in s:
        s["what_if"] += 2
    if "what_if" in s and ent.direction != 0 and ent.percent is not None and non_target and "rec_cost" not in s:
        s["what_if"] += 1
    if "machine_status" in s and ent.machines and not non_target:
        s["machine_status"] += 4  # a machine id and a state-like word: a status question
    if "machine_status" in s and not ent.machines and s["machine_status"] < 5:
        s.pop("machine_status")
    if ent.machines and "machine_status" in s and non_target:
        s["machine_status"] -= 3  # "why is M-01 overheating" is a variable question about a machine
    if "machine_compare" in s and len(ent.machines) < 2 and not re.search(r"\bmachines\b|\bvs\b|\bversus\b", q):
        s.pop("machine_compare")
    return s


@dataclass
class Understanding:
    """The classified question."""

    name: str
    confidence: float
    entities: Entities
    normalised: str
    follow_up: bool = False
    alternatives: list[str] = field(default_factory=list)


def understand(text: str, ctx: dict[str, Any] | None = None) -> Understanding:
    """Classify ``text``; use the previous turn's context ``ctx`` for follow-ups."""
    q = normalise(text)
    ent = extract(q)
    ctx = ctx or {}
    s = score(q, ent)
    ranked = sorted(s.items(), key=lambda kv: -kv[1])
    top, top_score = (ranked[0] if ranked else ("", 0.0))
    cue = bool(_FOLLOW_UP.search(q))
    prior = str(ctx.get("intent") or "")
    if prior and prior not in ("unknown", "clarify", "refuse_action", "capabilities") and (cue or top_score < _MIN_SCORE):
        # a follow-up: keep the previous intent, take new entities from this sentence, the rest from the previous turn
        strong_new = top_score >= 9 and not cue
        if not strong_new and (cue or ent.variables or ent.percent is not None or ent.machines or ent.bare_coolant):
            if not ent.variables and not ent.bare_coolant and ctx.get("variable"):
                ent.variables = [str(ctx["variable"])]
            if ent.percent is None and ctx.get("delta_pct") is not None:
                ent.percent = abs(float(ctx["delta_pct"]))
                if ent.direction == 0:
                    ent.direction = -1 if float(ctx["delta_pct"]) < 0 else 1
            return Understanding(prior, 0.6, ent, q, follow_up=True)
    if _ACTION_START.search(q) and not re.search(r"\b(?:what|why|how|which|can|could|is|are|does|do|would|should)\b", q):
        return Understanding("refuse_action", 0.9, ent, q)
    if top_score < _MIN_SCORE:
        return Understanding("unknown", 0.0, ent, q, alternatives=[k for k, _ in ranked[:3]])
    conf = min(1.0, top_score / 12)
    return Understanding(top, round(conf, 2), ent, q, alternatives=[k for k, v in ranked[1:4] if v >= _MIN_SCORE])


# ------------------------------------------------------------------------------------------------- answers
def _label(var: str) -> str:
    return SPEC_BY_NAME[var].label if var in SPEC_BY_NAME else var.replace("_", " ")


def _pct(x: float) -> str:
    return f"{100 * float(x):.0f}"


def _reply(text: str, kind: str, source: str, facts: dict[str, Any] | None = None, follow: list[str] | None = None) -> dict[str, Any]:
    return {"text": text, "kind": kind, "source": source, "source_label": SOURCE_LABELS[source], "facts": facts or {}, "follow_ups": follow or []}


def _clarify(text: str, options: list[str] | None = None, facts: dict[str, Any] | None = None) -> dict[str, Any]:
    out = _reply(text, "clarify", "assistant", facts, options or [])
    out["needs_clarification"] = True
    return out


def _actionable(svc: Any) -> list[str]:
    return [n for n, s in SPEC_BY_NAME.items() if getattr(s, "actionable", False)]


def _peer_line(peers: dict[str, dict[str, Any]], mid: str) -> str:
    p = peers.get(mid)
    if not p or not p.get("started"):
        return f"{mid} has not been started in this session, so there is no simulator state for it."
    risk = p.get("risk")
    faults = ", ".join(str(f).replace("_", " ") for f in p.get("faults", [])) or "none"
    state = "running" if p.get("running") else "paused"
    est = f"model-estimated failure risk {_pct(risk)}%" if risk is not None else "no risk estimate yet"
    inc = f", incident {p['incident']}" if p.get("incident") else ""
    return f"{mid}: {state}, {est}, active simulated faults: {faults}{inc}."


_CAPABILITY_TEXT = (
    "I answer from the platform's engines, not from guesses. You can ask me about: root causes and contributing variables "
    "(causal engine), 'what if' changes with a percentage (what-if simulator), recommendations (lowest cost, safest, compare, why this fix), "
    "how long a failure can still be prevented, the causal graph and what an arrow means, which sensors look unreliable, what the Safety "
    "Guardian decided and why, machines (status, comparison, highest risk, why the robot stopped) and what equipment such as a robotic arm, "
    "gripper, CNC machine, conveyor or inspection station is and does. I never change the machine."
)
_SUGGESTIONS = [
    "Why is the machine failing?", "What happens if coolant pressure increases by 5%?", "Which intervention has the lowest cost?",
    "Can this failure still be prevented?", "Is the recommended fix approved by the Safety Guardian?", "Which sensor is potentially unreliable?",
    "Explain the causal graph", "How does a robotic arm work?",
]


def _rank_decision(rec: Any) -> tuple[int, int, float]:
    d = str(getattr(getattr(rec.safety, "decision", None), "value", "NONE"))
    order = {"APPROVED": 0, "WARNING": 1, "HUMAN_REVIEW": 2, "REJECTED": 3, "NONE": 4}
    return order.get(d, 4), len(getattr(rec.safety, "violated", []) or []), float(rec.risk_after.high)


def _plan(rec: Any) -> str:
    return " & ".join(f"{_label(iv.var)} {iv.delta_pct:+g}%" for iv in rec.plan) or "no action"


def _decision(rec: Any) -> str:
    return str(getattr(getattr(rec.safety, "decision", None), "value", "not reviewed"))


def _recs(svc: Any) -> list[Any]:
    inc = svc.incident
    return list(inc.result.recommendations) if inc and inc.result else []


def _no_incident(svc: Any, what: str) -> dict[str, Any]:
    risk = svc._recent_risk() if getattr(svc, "rows", None) else None
    now = f" The model-estimated failure risk of {svc.machine_id} is currently {_pct(risk)}%." if risk is not None else ""
    return _reply(f"There is no active incident on {svc.machine_id}, so there is no {what} to report.{now} "
                  "Use 'Break the System' to inject a simulated fault.", "no_incident", "recommendation_engine", {"machine": svc.machine_id})


def answer_question(svc: Any, question: str, ctx: dict[str, Any] | None = None, peers: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
    """Understand ``question`` and answer it for the machine ``svc`` serves. ``peers`` holds the other machines' simulator state."""
    peers = peers or {}
    u = understand(question, ctx)
    ent = u.entities
    me: str = svc.machine_id
    out = _route(svc, u, peers)
    var = ent.variables[0] if ent.variables and ent.variables[0] != TARGET else None
    delta: float | None = None
    if ent.percent is not None:
        delta = ent.percent * (-1 if ent.direction < 0 else 1)
    if "intent" not in out:
        out["intent"] = {}
    out["intent"].update({"name": u.name, "machine": me, "variable": var, "delta_pct": delta, "confidence": u.confidence,
                          "follow_up": u.follow_up, "alternatives": u.alternatives, "entities": ent.to_dict()})
    out["context"] = {"intent": u.name if out["kind"] not in ("clarify", "unknown") else (ctx or {}).get("intent"),
                      "variable": var or (ctx or {}).get("variable"), "delta_pct": delta if delta is not None else (ctx or {}).get("delta_pct"), "machine": me}
    out["llm_used"] = False
    return out


def _route(svc: Any, u: Understanding, peers: dict[str, dict[str, Any]]) -> dict[str, Any]:
    ent = u.entities
    me: str = svc.machine_id
    name = u.name
    q = u.normalised
    if name == "refuse_action":
        return _reply("I never change the machine. Ask 'What happens if ... by N%?' for a prediction, or use 'Verify in simulator' on a recommendation.",
                      "refuse_action", "assistant", {}, ["What happens if coolant pressure increases by 5%?"])
    if ent.unknown_machines:
        return _clarify(f"There is no machine {', '.join(ent.unknown_machines)} here. The simulated machines are {', '.join(KNOWN_MACHINES)}.", list(KNOWN_MACHINES))
    if name == "capabilities":
        return _reply(_CAPABILITY_TEXT, "capabilities", "assistant", {}, _SUGGESTIONS[:5])
    cross = [m for m in ent.machines if m != me]
    if name == "machine_compare":
        return _machine_compare(svc, ent, peers)
    if name == "machine_highest":
        return _machine_highest(svc, peers)
    if cross and name != "machine_status":
        extra = " " + _peer_line(peers, cross[0]) if peers else ""
        return _clarify(
            f"This view is machine {me}; I run the causal analysis only for the machine selected in the top bar and have no model state for "
            f"{', '.join(cross)} here. Switch machine in the top bar, or ask about {me}.{extra}", [f"Why is {me} failing?", "Compare M-01 and M-02"])
    if name == "unknown":
        return _unknown(svc, u)
    if name == "machine_status":
        return _machine_status(svc, ent, peers)
    if name == "robot_stopping":
        return _robot_stopping(svc)
    if name in ("equipment", "variable_definition"):
        return _equipment(svc, u)
    if svc.twin is None:
        return _clarify("The twin is still training; ask again in a moment.")
    if name == "what_if":
        return _what_if(svc, u)
    if name in ("root_cause",):
        return _root_cause(svc)
    if name == "contributing":
        return _contributing(svc)
    if name == "why_variable":
        return _why_variable(svc, ent)
    if name == "explain_graph":
        out = svc.graph_in_words()
        return _reply(out["text"], "explain_graph", "causal_engine", out["facts"], ["What does an arrow mean?", "Explain the relationship between temperature and coolant pressure"])
    if name == "graph_arrow":
        return _reply(
            "Each arrow is a learned lagged link: the source variable at time t minus the lag influences the target at time t. The lag is in "
            "simulated minutes, the strength is a signed standardised effect (positive: both rise together; negative: the target falls when the "
            "source rises), and the confidence is how often the link reappeared in bootstrap resamples (below 60 % is flagged as low). "
            "Arrows come from data, so they are evidence of a causal link, not proof; some true links are missing.",
            "graph_arrow", "causal_engine", {"stability_flag_below": LOW_CONFIDENCE_STABILITY}, ["Explain the causal graph"])
    if name == "graph_relationship":
        return _relationship(svc, ent)
    if name == "preventability":
        return _preventability(svc, q)
    if name in ("rec_cost", "rec_safest", "rec_compare", "rec_why", "rec_best", "robust_compare"):
        return _recommendations(svc, name)
    if name in ("sensor_integrity", "sensor_why", "sensor_consistent"):
        return _sensors(svc, name, ent)
    if name in ("guardian", "guardian_why", "guardian_limits"):
        return _guardian(svc, name)
    return _unknown(svc, u)


def _unknown(svc: Any, u: Understanding) -> dict[str, Any]:
    ent = u.entities
    if ent.variables and ent.variables[0] != TARGET:
        v = ent.variables[0]
        lab = _label(v)
        opts = [f"Why is {lab.lower()} abnormal?", f"What happens if {lab.lower()} increases by 5%?", f"What is {lab.lower()}?"]
        return _clarify(f"What would you like to know about {lab}? I can explain why it is high or low, predict a change, or describe what it is.", opts, {"variable": v})
    if ent.machines:
        m = ent.machines[0]
        return _clarify(f"What would you like to know about {m}? I can give its status, explain its failure risk, or compare machines.", [f"What is happening with {m}?", f"Why is {m} failing?"])
    out = _reply(
        "I could not tell what you are asking. I answer questions about root causes, what-if changes, recommendations, failure prevention windows, the causal "
        "graph, sensor reliability, the Safety Guardian, machines and equipment. Try rephrasing, for example one of the suggestions below.",
        "unknown", "assistant", {"understood_as": None}, _SUGGESTIONS[:5])
    out["needs_clarification"] = True
    return out


def _what_if(svc: Any, u: Understanding) -> dict[str, Any]:
    ent = u.entities
    cands = [v for v in ent.variables if v != TARGET]
    if ent.bare_coolant and not cands:
        return _clarify("Do you mean coolant pressure or coolant flow?", ["What happens if coolant pressure increases by 5%?", "What happens if coolant flow increases by 5%?"])
    if not cands:
        return _clarify("Which parameter do you want to change? The adjustable ones are " + ", ".join(_label(v) for v in _actionable(svc)) + ".",
                        [f"What happens if {_label(v).lower()} increases by 5%?" for v in _actionable(svc)[:3]])
    var = cands[0]
    if var not in _actionable(svc):
        parents = [e.source for e in svc.twin.graph.parents(var, include_autocorrelation=False)][:3]
        hint = f" Its learned drivers include {', '.join(_label(p) for p in parents)}; ask about those." if parents else ""
        return _clarify(f"{_label(var)} is a consequence in this model, not something an operator can set directly, so a what-if change of it is not a valid intervention. "
                        f"The adjustable parameters are {', '.join(_label(v) for v in _actionable(svc))}.{hint}", [f"What happens if {_label(v).lower()} increases by 5%?" for v in _actionable(svc)[:3]], {"variable": var})
    if ent.percent is None:
        return _clarify(f"By how much? For example: 'What happens if {_label(var).lower()} {'decreases' if ent.direction < 0 else 'increases'} by 5%?'", None, {"variable": var})
    delta = ent.percent * (-1 if ent.direction < 0 else 1)
    if ent.direction == 0 and not re.search(_UP, u.normalised):
        delta = ent.percent
    if abs(delta) > 20:
        return _clarify("The model is only used for changes up to ±20%; ask for a smaller change.", None, {"variable": var, "delta_pct": delta})
    verb = "decrease" if delta < 0 else "increase"
    from causaltwin.explain.qa import ask as qa_ask

    ans = qa_ask(f"what happens if i {verb} {var.replace('_', ' ')} by {abs(delta):g}%", svc.twin, svc.history())
    facts = dict(ans.facts)
    text = ans.text + " This is a model prediction (not a measurement), based on the learned structural model and the current readings of " + svc.machine_id + "."
    return _reply(text, "what_if", "whatif_engine", facts, [f"And for {abs(delta) + 5:g}%?", "Which intervention has the lowest cost?"])


def _root_cause(svc: Any) -> dict[str, Any]:
    ans = ask_with_context("what is the root cause", svc.twin, svc.history(), {})
    text = ans.text + " This attribution comes from the learned causal graph and structural model (association plus model-based counterfactuals, not a controlled experiment)."
    return _reply(text, "root_cause", "causal_engine", ans.facts, ["Which variables contribute to this failure?", "Which intervention has the lowest cost?"])


def _contributing(svc: Any) -> dict[str, Any]:
    pm = svc.twin.postmortem(svc.history())
    top = [b for b in pm.blame if b.share >= 0.01][:5]
    if not top:
        return _reply("No upstream variable currently contributes noticeably to the failure risk.", "contributing", "causal_engine", pm.to_dict())
    items = "; ".join(f"{_label(b.var)} {_pct(b.share)}% (now {b.observed:.2f}, healthy {b.healthy:.2f})" for b in top)
    text = f"Variables contributing to the current failure risk, by model-attributed share: {items}. Shares come from the structural causal model."
    return _reply(text, "contributing", "causal_engine", pm.to_dict(), ["Explain the root cause", "Explain the causal graph"])


def _why_variable(svc: Any, ent: Entities) -> dict[str, Any]:
    cands = [v for v in ent.variables if v != TARGET]
    var = cands[0]
    ans = ask_with_context(f"why is {var.replace('_', ' ')} high", svc.twin, svc.history(), {})
    text = ans.text
    if ans.kind == "why":
        text += " Learned causes are evidence from data, not proof."
    return _reply(text, "why", "causal_engine", ans.facts, [f"What happens if I change {_label(var).lower()}?", "Explain the root cause"])


def _relationship(svc: Any, ent: Entities) -> dict[str, Any]:
    vs = [v for v in ent.variables if v != TARGET][:2]
    if len(vs) < 2:
        return _clarify("Which two variables? For example: 'Explain the relationship between temperature and coolant pressure'.")
    a, b = vs
    g = svc.twin.graph
    direct = [e for e in g.cross_edges() if {e.source, e.target} == {a, b}]
    facts: dict[str, Any] = {"variables": [a, b], "direct_links": [{"from": e.source, "to": e.target, "lag_steps": e.lag, "strength": round(e.strength, 2),
                                                                      "stability_pct": _pct(e.confidence)} for e in direct]}
    if direct:
        parts = []
        for e in sorted(direct, key=lambda x: -abs(x.strength)):
            low = " (low confidence)" if e.confidence < LOW_CONFIDENCE_STABILITY else ""
            parts.append(f"{_label(e.source)} → {_label(e.target)}, lag {e.lag} min, effect {e.strength:+.2f}, stability {_pct(e.confidence)}%{low}")
        return _reply("Learned direct link: " + "; ".join(parts) + ". A learned link is evidence of a causal influence, not proof.", "graph_relationship", "causal_engine", facts)
    path = _find_path(g, a, b) or _find_path(g, b, a)
    if path:
        facts["path"] = [{"from": e.source, "to": e.target, "lag_steps": e.lag, "strength": round(e.strength, 2)} for e in path]
        chain = " → ".join([_label(path[0].source)] + [_label(e.target) for e in path])
        return _reply(f"No direct learned link, but an indirect causal path exists: {chain}. Each step is a learned lagged link; the connection is indirect.", "graph_relationship", "causal_engine", facts)
    return _reply(f"The current causal graph has no learned link between {_label(a)} and {_label(b)}. That does not prove they are independent: "
                  "they may still be correlated through a common cause, and the graph misses some true links.", "graph_relationship", "causal_engine", facts)


def _find_path(g: Any, src: str, dst: str, max_hops: int = 3) -> list[Any] | None:
    frontier: list[tuple[str, list[Any]]] = [(src, [])]
    seen = {src}
    for _ in range(max_hops):
        nxt: list[tuple[str, list[Any]]] = []
        for node, path in frontier:
            for e in g.children(node):
                if e.is_autocorrelation or e.target in seen:
                    continue
                if e.target == dst:
                    return [*path, e]
                seen.add(e.target)
                nxt.append((e.target, [*path, e]))
        frontier = nxt
    return None


def _preventability(svc: Any, q: str) -> dict[str, Any]:
    try:
        p = svc.preventability("live")
    except (LookupError, ValueError, KeyError):
        return _reply("There is too little history for a preventability estimate yet.", "preventability", "preventability_engine", {"status": "insufficient_history"})
    status = str(p.get("status"))
    msg = str(p.get("message") or "")
    facts = {"status": status, "message": msg, "preventable_for_seconds": p.get("preventable_for_seconds"), "label": p.get("label")}
    if status in ("preventable_until", "preventable_throughout"):
        mins = float(p.get("preventable_for_seconds") or 0) / 60
        text = f"Model estimate (counterfactual): the failure can still be prevented for about {mins:.0f} more minutes by a safe single change. {msg}"
    else:
        text = msg or "A preventability window is not available for the current state."
    return _reply(text + " This is a model estimate, not a guarantee.", "preventability", "preventability_engine", facts, ["Which intervention has the lowest cost?", "Is the recommended fix approved by the Safety Guardian?"])


def _recommendations(svc: Any, name: str) -> dict[str, Any]:
    if name == "robust_compare":
        try:
            robust = svc.robust()
        except (LookupError, ValueError):
            robust = {"n_variants": 0, "standard": None, "robust": None}
        ans = ask_with_context("compare the standard and robust recommendations", svc.twin, svc.history(), {"robust": robust})
        return _reply(ans.text, "robust_comparison", "recommendation_engine", ans.facts)
    recs = _recs(svc)
    if not recs:
        return _no_incident(svc, "recommendation")
    if name == "rec_cost":
        top = min(recs, key=lambda r: r.cost)
        g = _decision(top)
        text = (f"The lowest-cost option is {_plan(top)} at cost {top.cost:g}, with predicted failure risk {_pct(top.risk_before)}% → {_pct(top.risk_after.value)}% "
                f"(range {_pct(top.risk_after.low)}–{_pct(top.risk_after.high)}%). Safety Guardian verdict: {g}"
                f"{' (executable)' if top.executable else ' (not executable in the simulator)'}. Costs are the configured per-variable cost units, not money.")
        return _reply(text, "lowest_cost", "recommendation_engine", {"rec_id": top.rec_id, "cost": top.cost, "guardian": g, "executable": bool(top.executable)}, ["Compare the available fixes", "Why was this intervention recommended?"])
    if name == "rec_safest":
        ranked = sorted(recs, key=_rank_decision)
        top = ranked[0]
        if top.safety is None:
            return _reply("The Safety Guardian has not reviewed the current recommendations yet, so I cannot rank them by safety.", "safest", "safety_guardian", {"rec_id": top.rec_id})
        g = _decision(top)
        text = (f"By the Safety Guardian's verdicts, the safest option is {_plan(top)}: decision {g}, "
                f"{len(top.safety.violated)} limit(s) violated, predicted risk after {_pct(top.risk_after.value)}% (upper bound {_pct(top.risk_after.high)}%). "
                "Ranking: approval status first, then fewest violated limits, then the lower upper bound of predicted risk.")
        if g != "APPROVED":
            text += " None of the options is fully approved, so a human must review before acting."
        return _reply(text, "safest", "safety_guardian", {"rec_id": top.rec_id, "decision": g, "violated": list(top.safety.violated)}, ["What limits were violated?", "Compare the available fixes"])
    if name == "rec_compare":
        rows = [f"{i + 1}. {_plan(r)}: cost {r.cost:g}, risk {_pct(r.risk_before)}% → {_pct(r.risk_after.value)}% ({_pct(r.risk_after.low)}–{_pct(r.risk_after.high)}%), Guardian {_decision(r)}" for i, r in enumerate(recs[:4])]
        return _reply("Available fixes (predicted by the model): " + " ".join(rows), "compare_fixes", "recommendation_engine",
                      {"options": [{"rec_id": r.rec_id, "cost": r.cost, "guardian": _decision(r)} for r in recs[:4]]}, ["Which intervention is safest?", "Why was this intervention recommended?"])
    top = recs[0]
    path = " → ".join([_label(top.causal_path[0].source)] + [_label(e.target) for e in top.causal_path]) if top.causal_path else "no learned causal path"
    flags = f" Flags: {'; '.join(top.low_confidence)}." if top.low_confidence else ""
    why = (f"{_plan(top)} is ranked first because it is predicted to bring the failure risk from {_pct(top.risk_before)}% to {_pct(top.risk_after.value)}% "
           f"(range {_pct(top.risk_after.low)}–{_pct(top.risk_after.high)}%) at cost {top.cost:g}. Causal path used: {path}. Refutation checks: {top.refutation_status}; "
           f"confidence {_pct(top.confidence)}%.{flags}")
    if name == "rec_best":
        why = f"Recommended: {why}"
    return _reply(why, "why_recommended", "recommendation_engine", {"rec_id": top.rec_id, "refutation": top.refutation_status}, ["Is the recommended fix approved by the Safety Guardian?", "Compare the available fixes"])


def _sensors(svc: Any, name: str, ent: Entities) -> dict[str, Any]:
    integ = svc.integrity()
    sensors = integ.get("sensors", [])
    if not sensors:
        return _reply("There is not enough recent data for a sensor integrity check yet.", "sensor_integrity", "sensor_integrity", {"status": integ.get("status")})
    suspects = [s for s in sensors if s.get("status") in ("sensor_fault_suspected", "ambiguous")]
    var = next((v for v in ent.variables if v != TARGET), None)
    if name == "sensor_consistent" and var:
        s = next((x for x in sensors if x["var"] == var), None)
        if s is None:
            return _reply(f"{_label(var)} is not one of the checked sensors.", "sensor_consistency", "sensor_integrity", {"variable": var})
        verdict = {"ok": "consistent with the sensors it is linked to", "real_change": "a real change: consistent with what its causes predict and the sensors it drives report",
                   "sensor_fault_suspected": "NOT consistent: a probable sensor fault", "ambiguous": "ambiguous: not enough evidence either way"}.get(str(s["status"]), str(s["status"]))
        return _reply(f"The {_label(var)} reading is {verdict} (integrity score {float(s['integrity']):.2f}). {s.get('reason') or ''}".strip(), "sensor_consistency", "sensor_integrity", {"sensor": s})
    if not suspects:
        return _reply("No sensor is currently classified as a probable sensor fault; all checked readings are consistent with what their causes and effects imply.", "sensor_integrity", "sensor_integrity",
                      {"suspected_sensors": [], "counts": integ.get("counts")}, ["Is this reading consistent with other sensors?"])
    if var and name == "sensor_why":
        suspects = [s for s in suspects if s["var"] == var] or suspects
    lines = "; ".join(f"{s['label']} ({s['status'].replace('_', ' ')}): {s.get('reason') or 'see the Sensors page'}" for s in suspects[:3])
    prefix = "Why flagged: " if name == "sensor_why" else "Potentially unreliable sensors: "
    return _reply(prefix + lines + ". Flagged readings are replaced by a model-inferred value (marked Inferred) before recommending.", "sensor_integrity", "sensor_integrity",
                  {"suspected_sensors": [s["var"] for s in suspects]}, ["Is this reading consistent with other sensors?"])


def _guardian(svc: Any, name: str) -> dict[str, Any]:
    recs = _recs(svc)
    if not recs:
        return _reply("There is no active recommendation for the Safety Guardian to review.", "guardian", "safety_guardian", {"intent": "guardian"})
    lead = next((r for r in recs if r.executable), recs[0])
    report = lead.safety
    if report is None:
        return _reply("The Safety Guardian has not reviewed the current recommendation yet.", "guardian", "safety_guardian", {"rec_id": lead.rec_id})
    decision = report.decision.value
    reasons = [str(x) for x in report.reasons]
    violated = [str(x) for x in report.violated]
    facts = {"rec_id": lead.rec_id, "decision": decision, "executable": bool(report.executable), "reasons": reasons, "violated": violated}
    if name == "guardian_limits":
        if violated:
            text = f"Limits violated by {_plan(lead)}: {'; '.join(violated)}."
        else:
            text = f"The Safety Guardian reports no violated limits for {_plan(lead)} (decision '{decision}')."
        return _reply(text, "guardian_limits", "safety_guardian", facts)
    if name == "guardian_why" and decision in ("APPROVED", "WARNING"):
        return _reply(f"The Safety Guardian did not reject {_plan(lead)}: its decision is '{decision}'" + (f". Notes: {'; '.join(reasons)}." if reasons else "."), "guardian", "safety_guardian", facts)
    text = f"The Safety Guardian's decision for {_plan(lead)} is '{decision}'"
    text += " (executable)." if report.executable else " (not executable in the simulator)."
    if reasons:
        text += " Reasons: " + "; ".join(reasons) + "."
    return _reply(text, "guardian", "safety_guardian", facts, ["What limits were violated?", "Which intervention is safest?"])


def _machine_status(svc: Any, ent: Entities, peers: dict[str, dict[str, Any]]) -> dict[str, Any]:
    target = ent.machines[0] if ent.machines else svc.machine_id
    if target != svc.machine_id:
        return _reply(_peer_line(peers, target) + " For its causal analysis, switch to it in the top bar.", "machine_status", "machine_state", {"machine": target, "peer": peers.get(target)})
    risk = svc._recent_risk() if getattr(svc, "rows", None) else None
    faults = [str(f.get("kind")).replace("_", " ") for f in svc.faults]
    inc = svc.incident
    parts = [f"{svc.machine_id} is {'running' if svc.running else 'paused'}"]
    if risk is not None:
        parts.append(f"model-estimated failure risk {_pct(risk)}%")
    parts.append("active simulated faults: " + (", ".join(faults) if faults else "none"))
    text = "; ".join(parts) + "."
    facts: dict[str, Any] = {"machine": svc.machine_id, "running": bool(svc.running), "risk": risk, "faults": faults, "incident": inc.id if inc else None}
    if inc and svc.twin is not None:
        try:
            pm = svc.twin.postmortem(svc.history())
            if pm.blame:
                text += f" Main root cause: {_label(pm.blame[0].var)} ({_pct(pm.blame[0].share)}% of the risk)."
                facts["root_cause"] = pm.blame[0].var
        except Exception:
            pass
    return _reply(text, "machine_status", "machine_state", facts, [f"Why is {svc.machine_id} failing?", "Which machine has the highest risk?"])


def _machine_compare(svc: Any, ent: Entities, peers: dict[str, dict[str, Any]]) -> dict[str, Any]:
    ids = ent.machines[:2] if len(ent.machines) >= 2 else [m for m in KNOWN_MACHINES if (peers.get(m) or {}).get("started")][:3]
    if len(ids) < 2:
        return _clarify("Which machines should I compare? For example: 'Compare M-01 and M-02'. Only started machines have simulator state.", ["Compare M-01 and M-02"])
    lines = [_peer_line(peers, m) for m in ids]
    return _reply("Simulator state side by side (model-estimated failure risk is a prediction, not a measurement): " + " ".join(lines), "machine_compare", "machine_state", {"machines": {m: peers.get(m) for m in ids}})


def _machine_highest(svc: Any, peers: dict[str, dict[str, Any]]) -> dict[str, Any]:
    rows = [(m, p) for m, p in peers.items() if p.get("started") and p.get("risk") is not None]
    if not rows:
        return _reply("No machine has a risk estimate yet.", "machine_highest", "machine_state", {})
    m, p = max(rows, key=lambda mp: float(mp[1]["risk"]))
    others = "; ".join(f"{k} {_pct(v['risk'])}%" for k, v in rows if k != m)
    text = f"{m} has the highest model-estimated failure risk, {_pct(p['risk'])}%" + (f" (others: {others})" if others else "") + ". Only started machines are compared; the risk is a prediction, not a measurement."
    return _reply(text, "machine_highest", "machine_state", {"machine": m, "risks": {k: v["risk"] for k, v in rows}}, [f"Why is {m} failing?"])


def _robot_stopping(svc: Any) -> dict[str, Any]:
    faults = [str(f.get("kind")).replace("_", " ") for f in svc.faults]
    now = (f"The simulator reports active fault(s) on {svc.machine_id}: {', '.join(faults)}; while a machine fault is active the simulated CNC is held and the arm runs at reduced speed. "
           if faults else f"{svc.machine_id} has no active simulated fault right now. ")
    text = (now + "The robot is a visual simulation, so the backend has no robot state and I cannot see whether it is stopped. In the simulated cell the arm stops or waits for these documented "
            "reasons: you paused it; a simulated cell safety fault (light curtain) stopped it smoothly; it is waiting for a gate (a part at the pick station, the CNC door and table ready, "
            "the inspection platform free or finished, or space on the output conveyor); or an active machine fault holds the CNC. The 'Production workflow' panel shows the stage and what it is waiting for.")
    return _reply(text, "robot_stopping", "machine_state", {"machine": svc.machine_id, "faults": faults, "robot_state_available": False}, ["How does a robotic arm work?", "What is the machine status?"])


def _equipment(svc: Any, u: Understanding) -> dict[str, Any]:
    ent = u.entities
    if u.name == "variable_definition" or (ent.topic is None and ent.variables):
        v = next((x for x in ent.variables if x != TARGET), None)
        if v is not None and v in SPEC_BY_NAME:
            s = SPEC_BY_NAME[v]
            act = "an adjustable parameter" if s.actionable else "a measured consequence that is not set directly"
            rng = f" Configured safe range {s.safe_range[0]:g}–{s.safe_range[1]:g} {s.unit}." if s.safe_range is not None else ""
            return _reply(f"{s.label} ({v}) is {act} of the simulated factory machine, measured in {s.unit or 'model units'}.{rng} {DISCLAIMER}", "variable_definition", "equipment_docs", {"variable": v, "unit": s.unit, "actionable": bool(s.actionable)},
                          [f"Why is {s.label.lower()} abnormal?"])
    topic = ent.topic
    if topic is None:
        return _unknown(svc, u)
    related = [TOPIC_BY_ID[r].title for r in topic.related if r in TOPIC_BY_ID]
    follow = [f"What is the {r.lower()}?" for r in related[:3]]
    return _reply(f"{topic.text} ({DISCLAIMER})", "equipment", "equipment_docs", {"topic": topic.id, "title": topic.title}, follow)
