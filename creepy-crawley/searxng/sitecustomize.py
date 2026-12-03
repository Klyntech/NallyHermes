"""Backport typing names used by current SearXNG to Python 3.10."""

import typing

from typing_extensions import NotRequired, Required

if not hasattr(typing, "NotRequired"):
    typing.NotRequired = NotRequired
if not hasattr(typing, "Required"):
    typing.Required = Required
