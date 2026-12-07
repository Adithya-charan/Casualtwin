"""Equipment documentation for the assistant: general explanations of the equipment in the simulated cell.

These are textbook-level descriptions of what each piece of equipment is and does. They are NOT readings from a plant,
NOT telemetry and say nothing about the state of any simulated machine; the assistant labels them as documentation.
Where the simulation has a concrete setting (e.g. the production line in the 3D view) the text says it is simulated.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Topic:
    """One documentation entry."""

    id: str
    title: str
    patterns: tuple[str, ...]  # regexes on the normalised question
    text: str
    related: tuple[str, ...] = ()


TOPICS: tuple[Topic, ...] = (
    Topic(
        "robot_joints", "Robot joints",
        (r"\bjoints?\b.*\b(robot|arm)\b|\b(robot|arm)\b.*\bjoints?\b|\bj[1-6]\b|\bwrist\b|\belbow\b|\bshoulder\b|\bflange\b|degrees of freedom|\baxes\b|\baxis\b.*\b(robot|arm)\b",),
        "A six-axis robot arm has six rotating joints, each adding one degree of freedom. In the simulated cell: J1 (base) swings the whole arm "
        "about the vertical axis; J2 (shoulder) and J3 (elbow) raise, lower and extend the arm to set the reach and height of the tool; "
        "J4 (forearm roll) rotates the forearm about its own axis; J5 (wrist bend) tilts the tool so it can point straight down; "
        "J6 (flange roll) turns the gripper about its axis so its fingers sit square to the part. Together they let the tool reach a position "
        "and an orientation; solving for the joint angles that reach a target is called inverse kinematics.",
        ("robot_arm", "gripper"),
    ),
    Topic(
        "gripper", "Gripper (end effector)",
        (r"\bgrippers?\b|\bend effectors?\b|\bfingers?\b|\bclaw\b|\btool head\b",),
        "A gripper (end effector) is the tool at the end of a robot arm that holds the workpiece. A parallel gripper has two fingers that close "
        "towards each other on opposite faces of the part and open to release it. In the simulated cell the gripper opens, is lowered over the part, "
        "closes to carry it, and opens again to release it at the CNC machine, inspection platform, output conveyor or reject bin.",
        ("robot_arm", "robot_joints"),
    ),
    Topic(
        "robot_arm", "Robotic arm",
        (r"\brobot(ic)?\b|\barm\b|\bmanipulator\b|\bpick and place\b|\bpick-and-place\b",),
        "A robotic arm is a programmable mechanical arm made of links connected by motorised joints, with a tool (usually a gripper) at its end. "
        "It repeats precise motions such as picking a part from one place and putting it in another. A controller plans a path, solves the joint "
        "angles for each target (inverse kinematics), drives the joint motors and checks safety conditions such as speed limits and stop circuits. "
        "In the simulated production line the arm takes a workpiece from the input conveyor, loads it into the CNC machine, moves the machined part to "
        "the inspection station and then to the output conveyor (PASS) or the reject bin (FAIL). This arm is a visual simulation: nothing is sent to real equipment.",
        ("robot_joints", "gripper", "production_line"),
    ),
    Topic(
        "cnc", "CNC machine",
        (r"\bcnc\b|\bmachining\b|\bmachine tool\b|\bmilling\b|\blathe\b|\bcomputer numerical\b",),
        "A CNC (computer numerical control) machine removes material from a workpiece by following a programmed tool path: a spindle turns a cutting "
        "tool while motorised axes move the tool or the table. Coolant is usually sprayed on the cut to carry heat and chips away, and a door keeps people "
        "and chips out while it runs. In the simulated cell the CNC accepts a raw part from the robot, closes its door, slides the table in, machines for a "
        "fixed simulated time, slides the table out and opens the door so the robot can unload it. The machining is a simulated animation and timer; "
        "it does not cut anything and the backend has no telemetry for it.",
        ("coolant_system", "production_line"),
    ),
    Topic(
        "conveyor", "Conveyor",
        (r"\bconveyors?\b|\bbelt\b|\bfeeder\b",),
        "A conveyor is a powered belt or chain that moves parts between stations without handling. The input conveyor presents raw workpieces at a fixed "
        "pick position for the robot; the output conveyor carries approved parts away, queues them and stops them at an end stop. Sensors or a "
        "controller stop and start the belt so parts do not collide. In this project the conveyors are simulated: a part appears at the pick station, "
        "and the output belt holds a few parts before the robot waits for space.",
        ("robot_arm", "production_line"),
    ),
    Topic(
        "inspection", "Inspection station",
        (r"\binspection\b|\binspect\b|\bscanner\b|\bquality (check|control|inspection)\b|\bpass(ed)? or fail",),
        "An inspection station checks a finished part against quality criteria, typically with a camera or laser scanner, and decides PASS or FAIL. "
        "A PASS part continues down the line; a FAIL part is diverted to a reject bin so it cannot ship. In the simulated cell the robot places the machined "
        "part on the inspection platform, a scan runs for a fixed simulated time and the result follows a deterministic rule (every third workpiece fails). "
        "It is NOT a real quality measurement.",
        ("reject_bin", "production_line"),
    ),
    Topic(
        "reject_bin", "Reject bin",
        (r"\breject(ion)? bin\b|\breject\b.*\bbin\b|\bscrap\b|\bdefective parts?\b",),
        "The reject bin collects parts that fail inspection so they are kept separate from good parts. In the simulated cell the robot drops a FAIL part "
        "into the bin and a red indicator flashes; a full bin is recycled back to the feeder by the simulation.",
        ("inspection",),
    ),
    Topic(
        "production_line", "Production line workflow",
        (r"\bproduction (line|workflow|cycle)\b|\bworkflow\b|\bassembly line\b|\bproduction cell\b",),
        "The simulated production line runs: input conveyor, robotic arm, CNC machine, inspection station, then the output conveyor (PASS) or the reject "
        "bin (FAIL), and the arm returns to repeat. The line is a deterministic simulation. The only instrumented machine with backend telemetry, a causal "
        "model and a failure risk is the simulated factory machine (M-01 and its siblings); the cell around it has no sensors in the backend.",
        ("robot_arm", "cnc", "conveyor", "inspection"),
    ),
    Topic(
        "light_curtain", "Safety interlocks and light curtains",
        (r"\blight curtain\b|\binterlock\b|\bemergency stop\b|\be-?stop\b|\bsafety stop\b|\bsafety fault\b",),
        "A light curtain is an optical barrier that detects a person entering a hazardous zone and triggers a stop; an emergency stop (e-stop) cuts "
        "motion power on demand; an interlock prevents an action unless a condition holds (for example the CNC door must be closed before machining). In the "
        "simulated cell a 'safety fault' button stops the arm smoothly, and an active simulated machine fault reduces the arm to 40 % speed. These are visual "
        "interlock policies, not certified safety functions.",
        ("robot_arm",),
    ),
    Topic(
        "coolant_system", "Coolant system",
        (r"\bcoolant system\b|\bcooling system\b|\bcoolant pump\b|\bcoolant loop\b",),
        "A coolant system circulates fluid through a pump, pipes and a heat exchanger to carry heat away from the motor and bearings. Its pressure and flow "
        "indicate whether it can still do that. In the simulated factory machine, low coolant pressure raises motor current and then temperature; the learned "
        "causal graph is what the platform uses to tell this root cause from the temperature symptom.",
        ("cnc",),
    ),
    Topic(
        "bearing", "Bearings",
        (r"\bbearings?\b",),
        "Bearings support a rotating shaft and let it turn with little friction. Wear, contamination or poor lubrication raises friction, vibration and "
        "temperature, and eventually causes failure. In the simulator, bearing wear is a hidden-state variable that is not directly actionable.",
        ("coolant_system",),
    ),
)

TOPIC_BY_ID = {t.id: t for t in TOPICS}
_ORDER = ("robot_joints", "gripper", "reject_bin", "light_curtain", "inspection", "cnc", "conveyor", "production_line", "coolant_system", "bearing", "robot_arm")
_RANKED = tuple(TOPIC_BY_ID[i] for i in _ORDER)


def find_topic(question: str) -> Topic | None:
    """The documentation topic a normalised question is about (most specific first), if any."""
    for t in _RANKED:
        if any(re.search(p, question) for p in t.patterns):
            return t
    return None


DISCLAIMER = (
    "General explanation of the simulated equipment: documentation, not a reading from a real plant, and not the live state of any machine."
)
