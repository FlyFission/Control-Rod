"""Optional offline development spike. Synthetic input only. Never run on uploads."""
from hashlib import sha256
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory
from time import perf_counter

from pypdf import PdfReader
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader


def synthetic_pdf(root):
    # Two pages share a header, but the exception applies only to the second row.
    pdf = root / "schedule.pdf"
    doc = Canvas(str(pdf), pagesize=(510, 235), invariant=True)
    for label, count, unit in (("North", "15", "minutes"), ("South*", "18", "hours")):
        doc.setFont("Helvetica-Bold", 14)
        doc.drawString(25, 200, "Synthetic schedule")
        for x, header, value in zip((25, 195, 365), ("Room", "Duration", "Unit"), (label, count, unit)):
            doc.setFont("Helvetica-Bold", 13)
            doc.drawString(x, 152, header)
            doc.setFont("Helvetica", 13)
            doc.drawString(x, 117, value)
        doc.line(25, 141, 460, 141)
        if label == "South*":
            doc.drawString(25, 52, "* Except on weekends.")
        doc.showPage()
    doc.save()
    return pdf


def run(*args):
    return check_output(args, text=True, timeout=10)


def evaluate(name, extract):
    start = perf_counter()
    pages = [[" ".join(row.split()) for row in page.splitlines()] for page in extract()]
    if len(pages) != 2:
        raise ValueError("Missing or extra pages")
    a, b = pages
    # Same-line association and exact units are required. Raw token recall alone
    # would miss the case where a parser silently exchanges the two values.
    result = {
        "headers": sum("Room Duration Unit" in page for page in pages),
        "rows": int("North 15 minutes" in a) + int("South* 18 hours" in b),
        "exception": int("* Except on weekends." in b and "* Except on weekends." not in a),
    }
    status = "intact" if list(result.values()) == [2, 2, 1] else "abstain"
    print(name, result, status, round(1000 * (perf_counter() - start), 2), "ms")


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        root = Path(directory)
        original = synthetic_pdf(root)
        run("pdftoppm", "-r", "200", "-png", original, root / "scan")
        images = [root / f"scan-{n}.png" for n in (1, 2)]
        scan = root / "scan.pdf"
        doc = Canvas(str(scan), pagesize=(510, 235), invariant=True)
        for image in images:
            doc.drawImage(ImageReader(str(image)), 0, 0, 510, 235)
            doc.showPage()
        doc.save()
        for pdf in (original, scan):
            print(pdf.name, sha256(pdf.read_bytes()).hexdigest())
            evaluate("pypdf", lambda: [page.extract_text() for page in PdfReader(pdf).pages])
            evaluate("pdftotext", lambda: run("pdftotext", "-layout", pdf, "-").removesuffix("\f").split("\f"))
        evaluate("tesseract on scan images", lambda: [run("tesseract", png, "stdout", "--psm", "6") for png in images])
