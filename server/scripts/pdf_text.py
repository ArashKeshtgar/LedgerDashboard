"""Print a PDF's text as UTF-8, one page after another."""
import sys

from pypdf import PdfReader

text = "\n".join(page.extract_text() or "" for page in PdfReader(sys.argv[1]).pages)
sys.stdout.buffer.write(text.encode("utf-8", "replace"))
