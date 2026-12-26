"""Indian tax and labour rules used by payroll, invoices and TDS, with the dates they apply from.

Everything here can change by notification. The values an owner may need to change locally (professional tax slabs, the PF
ceiling) can be overridden in Settings -> Payroll; the rest is dated so that old months keep their old rules.

Checked on 26 Dec 2026:
  * EPF wage ceiling: Rs 25,000 from 17 Sep 2026 (S.O. 5109(E)), Rs 15,000 before. September 2026 is worked out in two parts.
  * ESI wage limit: Rs 21,000 a month, Rs 25,000 for a person with disability (S.O. 6339(E), from 21 Nov 2026; same amounts before).
  * Professional tax in Tamil Nadu goes to the local body on HALF-YEARLY income. The bands are common; each corporation,
    municipality or panchayat sets its own amounts (these are Greater Chennai's from October 2024), so they are editable.
  * TDS on contractors: section 393(1) of the Income-tax Act, 2025 from 1 Apr 2026 (codes 1023 individual / HUF at 1%,
    1024 others at 2%); section 194C before.
  * GST: a tax invoice or credit note number has at most 16 characters (CGST Rule 46).
"""
import calendar
import math
import re
from datetime import date

PF_CEILING = [(date(2014, 9, 1), 15000), (date(2026, 9, 17), 25000)]
PF_RATE = 12.0
PF_EMPLOYER_RATE = 13.0  # 12% to PF / pension, 0.5% EDLI and 0.5% administration
ESI_LIMIT = 21000
ESI_LIMIT_DISABLED = 25000
ESI_RATE = 0.75
ESI_EMPLOYER_RATE = 3.25
PT_SLABS = [[21000, 0], [30000, 180], [45000, 425], [60000, 930], [75000, 1025], [None, 1250]]


def pf_ceiling_on(d):
    c = PF_CEILING[0][1]
    for frm, v in PF_CEILING:
        if d >= frm:
            c = v
    return c


def pf_wage(basic, year, month, ceiling=None):
    """The part of a month's basic + DA that PF is counted on. A ceiling that changes inside the month is applied day by day."""
    days = calendar.monthrange(year, month)[1]
    if ceiling:
        return min(basic, float(ceiling))
    parts = {}
    for n in range(1, days + 1):
        c = pf_ceiling_on(date(year, month, n))
        parts[c] = parts.get(c, 0) + 1
    return sum(min(basic * n / days, c * n / days) for c, n in parts.items())


def pf(basic, year, month, ceiling=None):
    """(employee, employer) in whole rupees."""
    w = pf_wage(basic, year, month, ceiling)
    return float(math.floor(w * PF_RATE / 100 + 0.5)), float(math.floor(w * PF_EMPLOYER_RATE / 100 + 0.5))


def esi_applies(full_month_wage, disabled=False):
    """The limit is tested on the full monthly wage, not on what is left after unpaid leave."""
    return full_month_wage <= (ESI_LIMIT_DISABLED if disabled else ESI_LIMIT)


def esi(wage):
    """(employee, employer), each rounded up to the next rupee."""
    up = lambda x: float(math.ceil(round(x, 4) - 1e-9))  # noqa: E731
    return up(wage * ESI_RATE / 100), up(wage * ESI_EMPLOYER_RATE / 100)


def professional_tax(monthly_gross, month, slabs=None):
    """This month's share of the half-yearly tax: one sixth, with the odd rupees taken in September and March."""
    half = monthly_gross * 6
    tax = 0
    for upto, amt in slabs or PT_SLABS:
        if upto in (None, "") or half <= float(upto):
            tax = float(amt or 0)
            break
    share = math.floor(tax / 6)
    return float(tax - share * 5) if month in (3, 9) else float(share)


# ------------------------------------------------------------------ TDS on contractors
PAN_RE = re.compile(r"^[A-Z]{5}\d{4}[A-Z]$")


def tds_contractor_pct(pan):
    """1% for an individual or HUF (4th letter of the PAN is P or H), 2% for others, 20% when there is no valid PAN."""
    p = (pan or "").strip().upper()
    if not PAN_RE.match(p):
        return 20.0
    return 1.0 if p[3] in "PH" else 2.0


def tds_section(on, pan=None):
    if str(on)[:10] >= "2026-04-01":
        p = (pan or "").strip().upper()
        code = "1023" if PAN_RE.match(p) and p[3] in "PH" else "1024"
        return f"393(1), code {code}"
    return "194C"


def tds_deposit_due(on):
    """The 7th of the next month; 30 April for March."""
    d = date.fromisoformat(str(on)[:10])
    if d.month == 3:
        return date(d.year, 4, 30).isoformat()
    y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return date(y, m, 7).isoformat()


# ------------------------------------------------------------------ number formats
GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
GSTIN_RE = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")


def gstin_check_digit(first14):
    total = 0
    for i, c in enumerate(first14):
        p = GST_CHARS.index(c) * (2 if i % 2 else 1)
        total += p // 36 + p % 36
    return GST_CHARS[(36 - total % 36) % 36]


def valid_gstin(v):
    return bool(GSTIN_RE.match(v)) and gstin_check_digit(v[:14]) == v[14]


FORMATS = {
    "gstin": (valid_gstin, "check the GSTIN: 15 characters, and the last one must match the rest"),
    "pan": (lambda v: bool(PAN_RE.match(v)), "a PAN has 10 characters, like ABCDE1234F"),
    "ifsc": (lambda v: bool(re.match(r"^[A-Z]{4}0[A-Z0-9]{6}$", v)), "an IFSC has 11 characters, like IDIB000P123"),
    "pin": (lambda v: bool(re.match(r"^[1-9]\d{5}$", v)), "a PIN code has 6 digits"),
}


GST_NUMBER_RE = re.compile(r"^[A-Z1-9][A-Z0-9/-]{0,15}$")


def gst_doc_number(fmt, br, fy, seq):
    """A tax-invoice / credit-note number that fits 16 characters, shortened step by step if the format is too long."""
    br = re.sub(r"[^A-Z0-9]", "", (br or "").upper()) or "HO"
    fy2 = fy.replace("-", "")
    s4 = f"{seq:04d}"
    tries = [(fmt, br, fy, s4), (fmt, br, fy2, s4), ("{br}/{fy}/{seq}", br, fy, s4), ("{br}/{fy}/{seq}", br, fy2, s4), ("{br}{fy}{seq}", br, fy2, s4), ("{br}{fy}{seq}", br[:5], fy2, str(seq))]
    for f, b, y, n in tries:
        try:
            code = f.format(co="SPI", br=b, fy=y, seq=n, doc="").upper()
        except (KeyError, IndexError, ValueError):
            continue
        if len(code) <= 16 and GST_NUMBER_RE.match(code):
            return code
    return f"{fy2}{seq}"[:16]
