"""Each setting of the stream's design has its own check (design_checks.CHECKS): what's kept, and what's said when not."""
from __future__ import annotations

import pytest

from app.services.stream_control import design
from app.services.stream_control.design_checks import CHECKS, apply


def now() -> dict:
    return design._settings_of({})


def test_every_setting_saved_is_checked():
    assert set(CHECKS) | {"cols", "rows", "cells"} == set(design.SAVED)


def test_only_what_is_sent_changes_and_none_leaves_it():
    d = now()
    apply(d, {"title": " The farm ", "border_color": "#aabbcc", "delay": None})
    assert d == {**now(), "title": "The farm", "border_color": "#AABBCC"}


def test_with_several_wrong_the_first_checked_is_what_is_said():
    with pytest.raises(ValueError, match="border's colour"):
        apply(now(), {"title": 5, "border_color": "red"})


@pytest.mark.parametrize(("sent", "says"), [
    ({"delay": 121}, "from 0 to 120 seconds"),
    ({"delay": True}, "from 0 to 120 seconds"),  # (not a number of seconds, though Python counts it as 1)
    ({"music_volume": 101}, "from 0 to 100%"),
    ({"music_from": []}, "at least one music folder"),
    ({"resolution": "4k"}, "720p, 1080p or 2K"),
    ({"seconds_each": 2}, "each camera has to be from 3"),
    ({"title": "x" * 101}, "this one has 101"),
    ({"cols": 2}, "each of the grid's 2 squares"),
    ({"cols": 1, "rows": 1, "cells": [{"text": "x" * 501}]}, "this one has 501"),
])
def test_what_cant_be_used_is_refused_saying_why(sent, says):
    with pytest.raises(ValueError, match=says):
        apply(now(), sent)
