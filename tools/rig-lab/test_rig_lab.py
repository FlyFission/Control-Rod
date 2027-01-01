"""Include the dependency-free rig tests in the existing tools CI job."""
from pathlib import Path
import subprocess


def test_rig_lab():
    directory = Path(__file__).resolve().parent
    tests = sorted(path.name for path in directory.glob("*.test.mjs"))
    assert tests
    subprocess.run(["node", "--test", *tests], cwd=directory, check=True, timeout=120)
