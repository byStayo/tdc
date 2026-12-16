"""Offline test of the retained pre-launch Survey of Market Expectations archive.

No trading labels, runtime OCR fallback, HTTP requests or release writes.
Older native PDFs omitted digits in their embedded font mapping. For these
specific layouts, read just the quarter table and compare the whole requested
column with the independent workbook. Never correct an OCR value by guessing.
"""

from datetime import date
from pathlib import Path
import argparse
import json
import os
import re
import runpy
import subprocess

survey = runpy.run_path(str(Path(__file__).with_name("research-nyfed-desk-survey.py")))
require = survey["require"]


def recognition(pixels, layout):
    result = subprocess.run(["tesseract", "stdin", "stdout", "-l", "eng", "--psm", str(layout)],
                            input=pixels, capture_output=True, check=True, timeout=25,
                            env={**os.environ, "OMP_THREAD_LIMIT": "1"})
    return result.stdout.decode().strip()


def blue_bands(rows, shade, fraction):
    marks = []
    for k, row in enumerate(rows):
        if row.count(shade) <= len(row) * fraction:
            continue
        if marks and k == marks[-1][1]:
            marks[-1][1] = k + 1
        else:
            marks.append([k, k+1])
    return marks


def tables(pdf, page, resolution):
    process = subprocess.run(["pdftoppm", "-singlefile", "-f", str(page), "-l", str(page), "-gray",
                              "-r", str(resolution), "-"], input=pdf, capture_output=True, timeout=16, check=True)
    fmt, size, depth, data = process.stdout.split(b"\n", 3)
    w, h = map(int, size.split())
    require(fmt == b"P5" and depth == b"255" and len(data) == w*h and w*h < 16_000_000,
            "Unexpected survey table raster")
    lines = [data[i:i+w] for i in range(0, len(data), w)]
    # These tables have white year and quarter labels on a light-blue band,
    # then four rows separated by dark rules. OCR the two contrasts separately.
    for top, bottom in blue_bands(lines, 174, .25):
        if not h/100 < bottom-top < h/48:
            continue
        following = lines[bottom:bottom+int(h*.101)]
        rules = blue_bands(following, 89, .5)
        if len(rules) != 5:
            continue
        left, right = lines[top].index(174), lines[top].rindex(174)+1
        invert = bytes(0 if tone > 204 else 255 for tone in range(256))
        head = b"".join(row[left:right].translate(invert) for row in lines[top:bottom])
        labels = recognition(b"P5\n%d %d\n255\n" % (right-left, bottom-top) + head, 7)
        last = rules[-1][0]
        content = recognition(b"P5\n%d %d\n255\n" % (w, last) + b"".join(following[:last]), 6)
        yield labels.split(), content.splitlines()


def read_column(headers, lines, year):
    # No inferred quarters. Verify all headings, all row labels, column counts,
    # number formatting in the target column, and only then consult the workbook.
    labels = re.sub(r"(?<=\d) Q", "Q", " ".join(headers)).split()
    target = f"{year}Q4"
    require(all(re.fullmatch(r"20\d\d(?:Q[1-4])?", s) for s in labels) and
            target in labels and labels == sorted(set(labels)), "Uncertain quarter headings")
    require(len(lines) == 4, "Unexpected policy row count")
    data = []
    for line, label in zip(lines, ["25th Percentile", "Median", "75th Percentile", "# of Respondents"]):
        require(line.startswith(label+" "), "Unexpected survey row")
        fields = line[len(label):].split()
        require(len(fields) == len(labels), "Unexpected survey width")
        value = fields[labels.index(target)]
        is_count = label.startswith("#")
        require(re.fullmatch(r"\d{2,3}" if is_count else r"-?\d+\.\d{2}%", value), "Unclear rate or count")
        data.append(survey["scaled"](value.removesuffix("%"), 1 if is_count else 100))
    return data


def archived_table(pdf, text, year):
    text = re.sub(r"[^\S\f]+", " ", text)
    match = re.search(r"Provide your estimate of the most likely outcome.*?target federal funds rate or range,"
                      r".*?midpoint of that range.*?In addition, provide your estimate of the longer", text, re.I | re.S)
    require(match, "Cannot locate the rate question")
    first = 1 + text[:match.start()].count("\f")
    last = first + match.group().count("\f")
    require(1 <= first <= last <= first+1 and last <= 12, "Unexpected question location")
    for dpi in (320, 300):
        candidates = [table for page in range(first, last+1) for table in tables(pdf, page, dpi)]
        if len(candidates) == 1:
            try:
                return read_column(*candidates[0], year)
            except ValueError:
                continue
    raise ValueError("An earlier rate table needs manual review")


def main(root, reference):
    source = lambda url: survey["capture"](root, url, False)
    index, calendar = survey["check_policy"]([source(survey[key]) for key in
                                              ["INDEX", "HUB", "HUB_SCRIPT", "TERMS", "CALENDAR"]])
    pairs = survey["index_pairs"](index)
    releases, changes, rendered = [], [], 0
    for pdf, book in reversed(pairs):
        documents = (*source(pdf), *source(book))
        legacy = bool(re.search(r"/2025/(jan|mar|may|jun|jul|sep)-2025-sme-results\.pdf$", pdf))
        item = survey["compare_originals"](*documents, reference, calendar, 0, archived_table if legacy else None)
        rendered += int(legacy)
        if releases:
            previous = releases[-1]
            if previous["year"] != item["year"]:
                # New calendar year. Re-read the prior forecast at the NEW horizon.
                previous = survey["compare_originals"](*prior_documents, reference, calendar, item["year"])
            require(previous["posted"] < item["posted"], "Publication order changed")
            changes.append(item["panels"][1][1] - previous["panels"][1][1])
        releases.append(item)
        prior_documents = documents
    require(len(releases) >= 2, "Need comparable surveys")
    print(json.dumps({"reports": len(releases), "renderedTables": rendered,
                      "firstPosted": releases[0]["posted"], "lastPosted": releases[-1]["posted"],
                      "matchedRevisions": len(changes), "higher": sum(c > 0 for c in changes),
                      "lower": sum(c < 0 for c in changes), "unchanged": changes.count(0),
                      "latestChangeBp": changes[-1], "prospectiveOutcomes": 0}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--receipt-date", type=date.fromisoformat, default=date(2026, 11, 23))
    receipt = parser.parse_args().receipt_date
    main(survey["WEB"] / ".consensus/private-nyfed-desk-survey" / str(receipt) / "qualified", receipt)
