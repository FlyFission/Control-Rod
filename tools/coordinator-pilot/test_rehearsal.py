from pathlib import Path
import tempfile
import unittest

from rehearsal import Hold, Trial, rehearse


class RehearsalTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_rehearsal(self):
        report = rehearse(self.root / "first")
        self.assertEqual(report, rehearse(self.root / "second"))
        self.assertEqual(report["nodes"], dict.fromkeys("ABC", "pass"))
        self.assertEqual(report["simulated_drafts"], 1)
        self.assertEqual(report["decision"], "Awaiting owner review")
        self.assertEqual(report["events"].count("start A"), 2)
        self.assertEqual(report["events"].count("start B"), 2)
        self.assertEqual(report["events"].count("start C"), 1)
        self.assertIn("B stale, C unchanged", report["events"])

    def test_unknown_worker_holds_reservation(self):
        t = Trial(self.root / "trial")
        with self.assertRaises(Hold):
            t.start("A")
        t.approve(1)
        t.start("A")
        t.lose_a()
        with self.assertRaises(Hold):
            t.finish("A")
        with self.assertRaises(Hold):
            t.reconcile_a(False)
        with self.assertRaises(Hold):
            t.start("A")
        t.start("C")
        self.assertEqual(t.writers, {"A": "unknown", "C": "active"})
        t.reconcile_a(True)
        t.finish("A")
        with self.assertRaises(Hold):
            t.start("B")

    def test_producer_changed_before_review(self):
        t = Trial(self.root / "trial")
        t.approve(1)
        t.start("A")
        t.finish("A")
        (t.root / "catalog/v2.json").write_bytes(b'{"item":{"label":"different"}}')
        with self.assertRaises(Hold):
            t.review_a()

    def prepared(self):
        t = Trial(self.root / "trial")
        t.approve(1)
        t.start("A")
        t.finish("A")
        t.review_a()
        for node in ("B", "C"):
            t.start(node)
            t.finish(node)
        t.lose_c_response()
        return t

    def test_missing_or_duplicate_receipt_blocks_without_resending(self):
        t = self.prepared()
        with self.assertRaises(Hold):
            t.handoff()
        t.revise()
        with self.assertRaises(Hold):
            t.approve(1)
        with self.assertRaises(Hold):
            t.start("A")
        for records in ([], [t.intent, t.intent], ["other"]):
            t.destination = records.copy()
            with self.assertRaises(Hold):
                t.reconcile_c()
            with self.assertRaises(Hold):
                t.lose_c_response()
            self.assertEqual(t.destination, records)

    def test_handoff_revalidates_even_equivalent_bytes(self):
        t = self.prepared()
        t.reconcile_c()
        t.handoff()
        for path in ("catalog/v2.json", "client/paths.json", "client/help.txt"):
            file = t.root / path
            prior = file.read_bytes()
            file.write_bytes(prior + b" ")
            with self.assertRaises(Hold):
                t.handoff()
            file.write_bytes(prior)

    def test_revision_invalidates_grant_and_consumer(self):
        t = self.prepared()
        t.reconcile_c()
        t.revise()
        t.approve(2)
        t.start("A")
        t.finish("A")
        t.review_a()
        with self.assertRaises(Hold):
            t.handoff()
        t.start("B")
        (t.root / "catalog/v2.json").write_bytes(b'{"item":{"label":"changed"}}')
        with self.assertRaises(Hold):
            t.finish("B")
