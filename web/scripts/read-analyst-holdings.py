"""Read five specific positions from an already verified private Form N-PORT."""
import hashlib
import json
import runpy
import sys
import xml.etree.ElementTree as ET
from decimal import Decimal
from pathlib import Path


def positions(xml, identifiers):
    if len(set(identifiers)) != 5 or len(identifiers) != 5:
        raise ValueError("Five fixed holdings required")
    return unique_positions(xml, identifiers)


def unique_positions(xml, identifiers):
    if not identifiers or len(set(identifiers)) != len(identifiers):
        raise ValueError("Distinct fixed holdings required")
    selected = {}
    for row in ET.fromstring(xml).findall(".//{*}invstOrSec"):
        codes = [item.get("value") for item in row.findall("{*}identifiers/{*}isin")]
        if not any(code in identifiers for code in codes):
            continue
        if len(codes) != 1 or codes[0] in selected:
            raise ValueError("Ambiguous share class")
        def field(name):
            values = row.findall("{*}" + name)
            if len(values) != 1 or not values[0].text:
                raise ValueError("Missing or ambiguous holding field")
            return values[0].text.strip()
        weight = Decimal(field("pctVal"))
        if (field("assetCat") != "EC" or field("payoffProfile") != "Long" or
                field("curCd") != "USD" or field("invCountry") != "US" or field("units") != "NS" or
                codes[0][2:-1] != field("cusip") or not (0 < weight < 100) or
                not (Decimal(field("balance")) > 0 and Decimal(field("valUSD")) > 0)):
            raise ValueError("Expected a positive US common equity position")
        selected[codes[0]] = [field("name"), float(weight)]
    if len(selected) != len(identifiers):
        raise ValueError("Fund did not report every selected holding")
    return [selected[code] for code in identifiers]


def read(root, symbol, identifiers, *, as_of=None):
    if symbol not in ("IWM", "DIA"):
        raise ValueError("Unexpected fund")
    flow = runpy.run_path(str(Path(__file__).with_name("collect-sec-etf-flows.py")))
    directory = root / ".consensus" / "private-sec-etf-flows"
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("Missing SEC archive")
    archive = directory / "v1"
    receipt = flow["last_cached"](archive, symbol, as_of=as_of)
    if receipt is None:
        raise ValueError("Missing SEC receipt")
    xml = flow["protected"](archive / symbol / receipt["accession"] / "filing.xml", 8_000_000)
    if hashlib.sha256(xml).hexdigest() != receipt["xmlSha256"]:
        raise ValueError("Form N-PORT changed during review")
    return {"receipt": receipt, "holdings": positions(xml, identifiers)}


if __name__ == "__main__":
    args = sys.argv[3:]
    as_of = None
    if args and args[0] == "--as-of":
        as_of, args = args[1], args[2:]
    print(json.dumps(read(Path(sys.argv[1]), sys.argv[2], args, as_of=as_of), allow_nan=False))
