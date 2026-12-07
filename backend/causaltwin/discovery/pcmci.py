"""PCMCI+ (tigramite) with ParCorr: the main published reference method."""

from __future__ import annotations

import warnings
from typing import Any

import numpy as np

from causaltwin.discovery.constraints import NO_CONSTRAINTS, Constraints
from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.graph import CausalGraph, Edge

METHOD = "pcmci_plus"


def discover_pcmci(
    data: DiscoveryData,
    tau_max: int = 5,
    pc_alpha: float = 0.05,
    alpha_level: float = 0.01,
    constraints: Constraints = NO_CONSTRAINTS,
    contemporaneous: bool = True,
    fdr_method: str = "none",
) -> CausalGraph:
    """Run tigramite PCMCI+ and keep its lagged (``tau >= 1``) ``-->`` links.

    Contemporaneous links (``tau = 0``) are searched when ``contemporaneous`` is true (that is
    what PCMCI+ is for) but are not part of the returned lagged graph; see
    :func:`count_contemporaneous` for how many it found.
    """
    from tigramite import data_processing as pp
    from tigramite.independence_tests.parcorr import ParCorr
    from tigramite.pcmci import PCMCI

    names = list(data.names)
    n_vars = len(names)
    frame = pp.DataFrame(
        {i: ep for i, ep in enumerate(data.episodes)},
        analysis_mode="multiple",
        var_names=names,
    )
    link_assumptions = _link_assumptions(names, tau_max, constraints, contemporaneous)
    pcmci = PCMCI(dataframe=frame, cond_ind_test=ParCorr(significance="analytic"), verbosity=0)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        result = pcmci.run_pcmciplus(
            tau_min=0 if contemporaneous else 1,
            tau_max=tau_max,
            pc_alpha=pc_alpha,
            link_assumptions=link_assumptions,
            reset_lagged_links=False,
            fdr_method=fdr_method,  # "fdr_bh" controls the false discovery rate over all links
        )
    graph: np.ndarray[Any, Any] = result["graph"]
    val: np.ndarray[Any, Any] = result["val_matrix"]
    pval: np.ndarray[Any, Any] = result["p_matrix"]
    edges: list[Edge] = []
    for i in range(n_vars):
        for j in range(n_vars):
            for lag in range(1, tau_max + 1):
                if graph[i, j, lag] == "-->" and pval[i, j, lag] < alpha_level:
                    edges.append(
                        Edge(
                            names[i],
                            names[j],
                            lag,
                            strength=float(val[i, j, lag]),
                            p_value=float(pval[i, j, lag]),
                            methods=(METHOD,),
                            agreement=1.0,
                        )
                    )
    n_samples = sum(max(len(ep) - tau_max, 0) for ep in data.episodes)
    return CausalGraph(
        nodes=tuple(names),
        edges=tuple(constraints.apply(edges)),
        method=METHOD,
        tau_max=tau_max,
        n_samples=n_samples,
    )


def count_contemporaneous(
    data: DiscoveryData, tau_max: int = 5, pc_alpha: float = 0.05
) -> int:
    """Number of same-time (``tau = 0``) links PCMCI+ reports (the truth has none)."""
    from tigramite import data_processing as pp
    from tigramite.independence_tests.parcorr import ParCorr
    from tigramite.pcmci import PCMCI

    frame = pp.DataFrame(
        {i: ep for i, ep in enumerate(data.episodes)},
        analysis_mode="multiple",
        var_names=list(data.names),
    )
    pcmci = PCMCI(dataframe=frame, cond_ind_test=ParCorr(significance="analytic"), verbosity=0)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        graph = pcmci.run_pcmciplus(tau_min=0, tau_max=tau_max, pc_alpha=pc_alpha)["graph"]
    return int(sum(1 for g in np.asarray(graph[:, :, 0]).ravel() if g not in ("", None)) // 2)


def _link_assumptions(
    names: list[str], tau_max: int, constraints: Constraints, contemporaneous: bool
) -> dict[int, dict[tuple[int, int], str]] | None:
    """Translate operator constraints into tigramite ``link_assumptions``."""
    if not constraints:
        return None
    tau_min = 0 if contemporaneous else 1
    out: dict[int, dict[tuple[int, int], str]] = {}
    for j, target in enumerate(names):
        links: dict[tuple[int, int], str] = {}
        for i, source in enumerate(names):
            for lag in range(tau_min, tau_max + 1):
                if lag == 0:
                    links[(i, 0)] = "o?o" if i != j else ""
                    if i == j:
                        links.pop((i, 0))
                    continue
                if constraints.is_forbidden(source, target, lag):
                    continue
                links[(i, -lag)] = "-->" if constraints.is_required(source, target, lag) else "-?>"
        out[j] = links
    return out
