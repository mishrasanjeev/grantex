"""Keep release metadata and client identification in agreement."""

from importlib.metadata import version

from grantex import __version__
from grantex._http import _SDK_VERSION


def test_distribution_and_http_versions_match() -> None:
    assert __version__ == version("grantex")
    assert _SDK_VERSION == __version__
