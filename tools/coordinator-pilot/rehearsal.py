"""Offline reference exercise. All writers, reviews and draft receipts are simulated."""
import hashlib
import json
from pathlib import Path
import tempfile

import pilot


class Hold(Exception):
    """The trial cannot safely advance."""


def require(condition, why):
    if not condition:
        raise Hold(why)


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Trial:
    """Fixed A -> B and independent C. No external destinations or user commands."""

    def __init__(self, root):
        pilot.create(root)
        self.root = root
        self.version = 1
        self.grant = None
        self.writers = {}
        self.finished = set()
        self.produced = self.reviewed = self.tested = self.paths = None
        self.intent = self.receipt = None
        self.destination = []
        self.events = ["draft v1"]

    def approve(self, version):
        require(version == self.version and self.grant is None, "wrong or repeated grant")
        self.grant = version
        self.events.append(f"approve v{version}")

    def start(self, node):
        require(self.grant == self.version, "unapproved version")
        require(node in ("A", "B", "C") and node not in self.finished, "invalid start")
        require(node not in self.writers and len(self.writers) < 2, "writer reserved")
        if node == "B":
            require(self.reviewed and pilot.grade(self.root)["inputs"] == self.reviewed,
                    "review the current catalog first")
        self.writers[node] = "active"
        self.events.append(f"start {node}")

    def lose_a(self):
        require(self.writers.get("A") == "active", "no active producer")
        self.writers["A"] = "unknown"
        self.events.append("A contact lost")

    def reconcile_a(self, same_worker):
        require(self.writers.get("A") == "unknown" and same_worker is True,
                "cannot establish custody")
        self.writers["A"] = "active"
        self.events.append("reattach A")

    def _write(self, name, content):
        path = self.root / name
        require(not self.root.is_symlink() and not path.parent.is_symlink(), "linked directory")
        with tempfile.NamedTemporaryFile(dir=self.root, delete=False) as out:
            out.write(content)
        Path(out.name).replace(path)

    def finish(self, node):
        require(self.writers.get(node) == "active", "no active writer")
        if node == "A":
            label = "fern" if self.version == 1 else "moss"
            self._write("catalog/v2.json", json.dumps({"item": {"label": label}}).encode())
            self.produced = pilot.grade(self.root)["inputs"]
        elif node == "B":
            require(self.reviewed == pilot.grade(self.root)["inputs"], "inputs moved")
            self._write("client/paths.json", b'{"v1":["name"],"v2":["item","label"]}\n')
            require(pilot.grade(self.root, self.reviewed)["nodes"]["B"] == "pass", "test failed")
            self.tested = self.reviewed
            self.paths = digest(pilot.read(self.root, "client/paths.json"))
        else:
            self._write("client/help.txt", b"read catalog/v1.json\n")
        del self.writers[node]
        self.finished.add(node)
        self.events.append(f"finish {node}")

    def review_a(self):
        result = pilot.grade(self.root)
        require("A" in self.finished and result["nodes"]["A"] == "pass", "invalid producer")
        require(result["inputs"] == self.produced, "unreviewed producer change")
        self.reviewed = result["inputs"]
        self.events.append(f"review A {self.reviewed}")

    def lose_c_response(self):
        require("C" in self.finished and self.intent is None, "existing or unready draft")
        require(pilot.grade(self.root)["nodes"]["C"] == "pass", "invalid help")
        # Identity follows C's unchanged deliverable across versions.
        self.intent = digest(pilot.read(self.root, "client/help.txt"))
        self.destination.append(self.intent)
        self.events.append("C draft response lost")

    def reconcile_c(self):
        require(self.intent and self.destination == [self.intent], "unknown or duplicate receipt")
        require(digest(pilot.read(self.root, "client/help.txt")) == self.intent, "help changed")
        self.receipt = self.intent
        self.events.append("found C draft")

    def revise(self):
        require(self.version == 1 and self.finished == {"A", "B", "C"}, "unexpected revision")
        self.version = 2
        self.grant = self.reviewed = self.receipt = None
        self.finished = {"C"}
        self.events.append("draft v2, hold A and B")

    def handoff(self):
        require(self.grant == self.version and self.finished == {"A", "B", "C"}, "unfinished plan")
        require(self.receipt and self.destination == [self.receipt], "unresolved draft")
        require(self.reviewed and self.tested == self.reviewed, "review moved")
        result = pilot.grade(self.root, self.tested)
        require(set(result["nodes"].values()) == {"pass"}, "stale or failing files")
        require(self.paths == digest(pilot.read(self.root, "client/paths.json")), "client moved")
        return dict(result, simulation=True, version=self.version, client_digest=self.paths,
                    simulated_drafts=len(self.destination), help_digest=self.receipt,
                    decision="Awaiting owner review", events=list(self.events))


def rehearse(root):
    trial = Trial(root)
    trial.approve(1)
    trial.start("A")
    trial.start("C")
    trial.lose_a()
    trial.finish("C")
    trial.reconcile_a(same_worker=True)
    trial.finish("A")
    trial.review_a()
    trial.start("B")
    trial.finish("B")
    trial.lose_c_response()
    trial.revise()
    trial.reconcile_c()
    trial.approve(2)
    trial.start("A")
    trial.finish("A")
    changed = pilot.grade(root, trial.tested)
    require(changed["nodes"] == {"A": "pass", "B": "stale", "C": "pass"},
            "unexpected invalidation")
    trial.events.append("B stale, C unchanged")
    trial.review_a()
    trial.start("B")
    trial.finish("B")
    return trial.handoff()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        print(json.dumps(rehearse(Path(temp) / "trial"), indent=2, sort_keys=True))
