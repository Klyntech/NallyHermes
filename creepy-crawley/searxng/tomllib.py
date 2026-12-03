"""Python 3.10 compatibility shim for the stdlib tomllib module."""

from tomli import TOMLDecodeError, load, loads

__all__ = ["TOMLDecodeError", "load", "loads"]
