"""Print the text of each PDF named on the command line, as a JSON list in
the same order. A PDF that can't be read is null; the reason goes to stderr."""
import json
import sys

from pypdf import PdfReader


def text_of(path):
    try:
        return "\n".join(page.extract_text() or "" for page in PdfReader(path).pages)
    except Exception as err:  # one broken file must not stop the others
        print(f"{path}: {err}", file=sys.stderr)
        return None


print(json.dumps([text_of(path) for path in sys.argv[1:]]))
