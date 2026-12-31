"""
What's to be done with each of the stream folder's files to bring Farmhand's own copy and the NAS folder in step
(nas_copy.py does it). Only decided here: nothing is read, copied or taken out, so every case can be tested by itself.
"""
from __future__ import annotations

from enum import Enum

Seen = tuple[int, int]  # a file as found on one side: (size, modified ns)
Was = list  # as it was when the two were last the same: [size, modified here, modified on the NAS]


class Do(Enum):
    NOTHING = "nothing"  # neither side changed since
    REMEMBER = "remember"  # the same file on both sides: only noted as such
    COPY_OUT = "copy out"  # to the NAS
    COPY_IN = "copy in"  # from the NAS
    TAKE_OUT_THERE = "take out there"  # it was taken out through Farmhand
    TAKE_OUT_HERE = "take out here"  # it was taken out on the NAS by hand
    FORGET = "forget"  # gone from both sides


def decide(here: Seen | None, there: Seen | None, was: Was | None, nas_emptied: bool = False) -> Do:
    """
    What to do with one file (or a slideshow's folder, for which COPY_OUT and COPY_IN mean making it there or here).
    None: not on that side, or never seen the same on both. nas_emptied: the NAS folder has none of what it had, which
    isn't taken as everything having been deleted by hand, so what's here is copied out again rather than taken out.
    """
    if here and there:
        return _on_both_sides(here, there, was)
    if here:
        return Do.TAKE_OUT_HERE if was and not nas_emptied else Do.COPY_OUT
    if there:
        return Do.TAKE_OUT_THERE if was else Do.COPY_IN
    return Do.FORGET


def _on_both_sides(here: Seen, there: Seen, was: Was | None) -> Do:
    if here == there:
        return Do.REMEMBER
    here_changed = was is None or list(here) != [was[0], was[1]]
    there_changed = was is None or list(there) != [was[0], was[2]]
    if here_changed and there_changed:
        return Do.COPY_OUT if here[1] >= there[1] else Do.COPY_IN  # the newer wins
    if here_changed:
        return Do.COPY_OUT
    return Do.COPY_IN if there_changed else Do.NOTHING
