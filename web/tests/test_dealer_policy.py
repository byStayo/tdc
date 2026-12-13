from copy import deepcopy
from pathlib import Path
import runpy
import unittest

scripts = Path(__file__).resolve().parents[1] / "scripts"
survey = runpy.run_path(str(scripts / "research-nyfed-desk-survey.py"))
archive = runpy.run_path(str(scripts / "check-dealer-history.py"))
release = {"distributed": "2026-01-13", "responsesDue": "2026-01-20"}
table = """Provide your estimate of the most likely outcome (i.e., the mode)
for the target federal funds rate or range, using the midpoint of that range in providing your response.
2027 Q3  2027 Q4  2028 Q1
25th Percentile 2.00% 3.13% 2.00%
Median 2.50% 3.25% 2.50%
75th Percentile 3.00% 3.88% 3.00%
# of Respondents 53 52 51
In addition, provide your estimate of the longer run target"""


def rows():
    example = "Example policy question"
    # Deliberately synthetic question. Exercise the fingerprint comparison
    # without reproducing the source text in the test.
    result = []
    for name, values in zip(survey["PANELS"], [
            (".0313", ".0325", ".0388", "52"), (".0313", ".0338", "3.8799999999999998E-2", "20"),
            (".0313", ".0313", ".0388", "32")]):
        for key, value in zip(survey["STATISTICS"], values):
            result.append(dict(panel_type=name, aggregation=key, aggregation_value=value,
                               survey_release_date=release["distributed"], survey_due_date=release["responsesDue"],
                               question_tag="fftr_pathofmodes", question_text=example,
                               subject="fed_funds_target_range", question_type="path_of_modes",
                               question_mode="levels", value_tag="fftr_pathofmodes_2027q4",
                               horizon_date="2027-12-31", horizon="2027 Q4", top_header_value="2027 Q4"))
    return result


class DealerEstimateTest(unittest.TestCase):
    def test_horizon_is_fixed(self):
        read = survey["modal_pdf"]
        self.assertEqual(read(table, 2027), [313, 325, 388, 52])
        for bad in (table + table, table.replace("2027 Q3", "2027 Q4"),
                    table.replace("52 51", "52"), table.replace("2027 Q4", "2028 Q4"),
                    table.replace("midpoint", "upper bound"), table.replace("3.13%", "3.138%")):
            with self.assertRaises(ValueError):
                read(bad, 2027)

    def test_workbook_checked_before_accepting(self):
        data = rows()
        read = survey["modal_panels"]
        with self.assertRaises(ValueError):
            read(data, 2027, release)
        ref = read.__globals__
        saved = ref["CHANGE_QUESTION"]
        ref["CHANGE_QUESTION"] = survey["sha"](b"example policy question")
        try:
            self.assertEqual(read(data, 2027, release)[1], [313, 338, 388, 20])
            for index, key, value in ((0, "aggregation_value", "3.13"), (1, "question_text", "different"),
                                      (3, "aggregation_value", "50"), (5, "horizon_date", "2028-12-31"),
                                      (6, "horizon", "2027 Q3"), (7, "panel_type", "Combined"),
                                      (11, "aggregation_value", "9"), (8, "survey_due_date", "2026-01-22")):
                modified = deepcopy(data)
                modified[index][key] = value
                with self.assertRaises(ValueError):
                    read(modified, 2027, release)
            for missing in (data[:-1], data + [data[-1]]):
                with self.assertRaises(ValueError):
                    read(missing, 2027, release)
        finally:
            ref["CHANGE_QUESTION"] = saved

    def test_never_guess_an_ocr_cell(self):
        read = archive["read_column"]
        lines = table.splitlines()[3:7]
        headers = ["2027Q3", "2027Q4", "2028Q1"]
        self.assertEqual(read(headers, lines, 2027), [313, 325, 388, 52])
        with self.assertRaises(ValueError):
            read(["2027Q3", "202704", "2028Q1"], lines, 2027)
        with self.assertRaises(ValueError):
            read(headers, [lines[0].replace("3.13%", "3.138%"), *lines[1:]], 2027)
