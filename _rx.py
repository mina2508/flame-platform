import sys, re
path = r"c:\Users\MinaNashed\OneDrive - Mondia Media Germany GmbH\Desktop\My stuff\Flame requirements reports\FLAME Platform — Requirements v1 (2).pdf"
text = ""
try:
    from pypdf import PdfReader
    text = "\n".join((p.extract_text() or "") for p in PdfReader(path).pages)
except Exception:
    try:
        from PyPDF2 import PdfReader
        text = "\n".join((p.extract_text() or "") for p in PdfReader(path).pages)
    except Exception as e:
        print("NOLIB:" + str(e)); sys.exit(0)
# find visitation-related lines
low = text.lower()
for kw in ["visitation", "principal visit", "classroom visit", "visit"]:
    for m in re.finditer(kw, low):
        s = max(0, m.start()-400); e = min(len(text), m.start()+700)
        print("==== ctx for '%s' ====" % kw)
        print(text[s:e].strip())
        print()
        break
