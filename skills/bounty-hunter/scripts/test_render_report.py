#!/usr/bin/env python3
"""Tests for bounty-hunter report rendering."""

import re
import unittest
from pathlib import Path
from unittest.mock import patch

from render_report import (
    embedded_diffs_script,
    format_generated_at,
    open_report,
    parse_args,
    render_page,
)


class ReportRendererTests(unittest.TestCase):
    def test_skill_startup_questions(self):
        skill_root = Path(__file__).resolve().parent.parent
        skill_text = (skill_root / "SKILL.md").read_text(encoding="utf-8")

        self.assertIn("Conversations in this repository", skill_text)
        self.assertIn("All conversations", skill_text)
        self.assertIn("Choose projects to analyze", skill_text)
        self.assertIn("Project skills + global skills", skill_text)
        self.assertIn("Project skills only", skill_text)
        self.assertIn("chunk_paths", skill_text)
        self.assertIn("one local child agent for each chunk", skill_text)

    def test_skill_scores_verbosity_and_procedure_compliance(self):
        skill_root = Path(__file__).resolve().parent.parent
        skill_text = (skill_root / "SKILL.md").read_text(encoding="utf-8")
        procedure_text = (
            skill_root / "scorers" / "procedure-compliance.md"
        ).read_text(encoding="utf-8")
        verbosity_text = (skill_root / "scorers" / "verbosity.md").read_text(encoding="utf-8")

        self.assertIn(
            "$SKILL_ROOT/scorers/procedure-compliance.md",
            skill_text,
        )
        self.assertIn("$SKILL_ROOT/scorers/verbosity.md", skill_text)
        self.assertIn("raw_procedure_compliance", skill_text)
        self.assertIn("raw_verbosity", skill_text)
        self.assertIn(
            "A conversation fails when at least one applicable efficiency, "
            "code-quality, procedure-compliance, or verbosity score is below "
            "`0.5`",
            skill_text,
        )
        self.assertIn("name: Procedure Compliance", procedure_text)
        self.assertIn("name: Verbosity", verbosity_text)

        page = render_page({
            "scores": {
                "efficiency": 1.0,
                "code_quality": 0.9,
                "procedure_compliance": 0.8,
                "verbosity": 0.7,
                "skill_coverage": 0.6,
                "overall": 0.83,
            },
        })
        self.assertIn("Procedure Compliance", page)
        self.assertIn("Verbosity", page)

    def test_code_diffs_follow_os_theme(self):
        bundle = embedded_diffs_script()

        self.assertIn('themeType:"system"', bundle)
        self.assertIn(
            'theme:{dark:"pierre-dark",light:"pierre-light"}',
            bundle,
        )

    def test_report_follows_os_theme(self):
        page = render_page({
            "scores": {
                "efficiency": 1.0,
                "code_quality": 1.0,
                "skill_coverage": 1.0,
                "overall": 1.0,
            },
        })

        self.assertIn('<meta name="color-scheme" content="light dark">', page)
        self.assertIn("@media (prefers-color-scheme: dark)", page)
        self.assertIn("--page-bg: #0f0d14", page)
        self.assertIn("background: var(--surface)", page)
        self.assertIn(
            "--mono-font: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            page,
        )
        self.assertIn("--diffs-font-family: var(--mono-font)", page)
        self.assertIn("--diffs-header-font-family: var(--mono-font)", page)

    def test_long_diffs_collapse_at_the_same_height_in_css_and_script(self):
        page = render_page({"scores": {"overall": 1.0}})

        css_height = re.search(r"max-height: (\d+)px; overflow: hidden;", page)
        script_height = re.search(r"var CLAMP = (\d+);", page)
        self.assertIsNotNone(css_height)
        self.assertIsNotNone(script_height)
        self.assertEqual(css_height[1], script_height[1])
        self.assertNotIn("__CLAMP__", page)

    def test_report_shows_harness_and_no_warp_footer(self):
        page = render_page({
            "generated_at": "2026-08-25T00:00:00Z",
            "harness": "claude",
            "handle": "example",
            "scores": {
                "efficiency": 1.0,
                "code_quality": 1.0,
                "skill_coverage": 1.0,
                "overall": 1.0,
            },
        })

        self.assertIn(
            "Generated August 25, 2026 at 12:00 AM UTC &middot; harness: claude",
            page,
        )

    def test_generated_timestamp_formatting(self):
        self.assertEqual(
            format_generated_at("2026-08-27T22:06:10.421941+00"),
            "August 27, 2026 at 10:06 PM UTC",
        )
        self.assertEqual(format_generated_at("not-a-date"), "not-a-date")

    def test_open_report_uses_default_browser_with_file_uri(self):
        report_path = Path("/tmp/bounty hunter/report.html")
        args = parse_args([str(report_path), "--open"])

        self.assertEqual(args.report_path, str(report_path))
        self.assertTrue(args.open_browser)

        with patch("render_report.webbrowser.open", return_value=True) as browser_open:
            self.assertTrue(open_report(report_path))

        browser_open.assert_called_once_with(
            report_path.absolute().as_uri(),
            new=2,
        )

        with patch("render_report.webbrowser.open", side_effect=OSError):
            self.assertFalse(open_report(report_path))

    def test_share_card_uses_bounty_hunter_attribution(self):
        page = render_page({
            "scores": {
                "efficiency": 1.0,
                "code_quality": 1.0,
                "skill_coverage": 1.0,
                "overall": 1.0,
            },
        })

        self.assertIn('"stamp": "Get your report with /bounty-hunter"', page)
        self.assertIn('"eyebrow": "bounty-hunter"', page)
        self.assertIn("text('# ' + CARD.eyebrow", page)

    def test_report_metric_lines_animate(self):
        page = render_page({
            "scores": {
                "efficiency": 0.75,
                "code_quality": 0.93,
                "procedure_compliance": 0.88,
                "verbosity": 0.81,
                "skill_coverage": 0.74,
                "overall": 0.82,
            },
        })

        self.assertIn(
            "animation: bounty-hunter-fill 700ms "
            "cubic-bezier(0.22, 1, 0.36, 1) var(--metric-delay) both",
            page,
        )
        self.assertIn("@keyframes bounty-hunter-fill", page)
        self.assertIn("from { transform: scaleX(0); }", page)
        self.assertIn("to { transform: scaleX(1); }", page)
        self.assertIn("width:75%;--metric-delay:180ms", page)
        self.assertIn("width:93%;--metric-delay:290ms", page)
        self.assertIn("width:88%;--metric-delay:400ms", page)
        self.assertIn("width:81%;--metric-delay:510ms", page)
        self.assertIn("width:74%;--metric-delay:620ms", page)
        self.assertIn("@media (prefers-reduced-motion: reduce)", page)
        self.assertIn(".bar-fill { animation: none; }", page)
        self.assertIn(
            "gap = CARD.bars.length > 3 ? 12 : 28",
            page,
        )
        self.assertIn(
            "CARD.bars.length * rowH + (CARD.bars.length - 1) * gap",
            page,
        )

    def test_skill_output_uses_report_label(self):
        skill_path = Path(__file__).resolve().parent.parent / "SKILL.md"
        skill_text = skill_path.read_text(encoding="utf-8")

        self.assertIn(
            'render_report.py" "$REPORT_DIR/report.json" --open',
            skill_text,
        )
        self.assertIn(
            "- Your agent skill report: file://$REPORT_DIR/report.html",
            skill_text,
        )
        self.assertNotIn("[View in browser]", skill_text)

    def test_skill_edits_only_use_failed_conversations(self):
        skill_path = Path(__file__).resolve().parent.parent / "SKILL.md"
        skill_text = skill_path.read_text(encoding="utf-8")

        self.assertIn(
            "`raw_efficiency` = mean of efficiency scores across all scored sessions",
            skill_text,
        )
        self.assertIn(
            "`curve(score) = 0.5 + 0.5 * score`",
            skill_text,
        )
        self.assertIn(
            "`overall = 0.25 * efficiency + 0.25 * code_quality + "
            "0.2 * procedure_compliance + 0.15 * verbosity + "
            "0.15 * skill_coverage.`",
            skill_text,
        )
        self.assertIn(
            "from each conversation's raw, uncurved scorer results",
            skill_text,
        )
        self.assertIn(
            "Use only `failed_conversations` as evidence for "
            "skill-improvement suggestions and draft skill edits",
            skill_text,
        )

    def test_report_renders_letter_grade(self):
        page = render_page({
            "scores": {
                "efficiency": 0.7,
                "code_quality": 0.7,
                "skill_coverage": 0.8,
                "overall": 0.7,
            },
        })

        self.assertIn('<div class="grade">C-</div>', page)
        self.assertIn('<div class="grade-label">overall 70</div>', page)


if __name__ == "__main__":
    unittest.main()
