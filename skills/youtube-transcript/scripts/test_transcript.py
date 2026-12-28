import unittest
from types import SimpleNamespace as NS

from transcript import choose, render, video_id


class TranscriptTest(unittest.TestCase):
    def test_video_id(self):
        for value in (
            "c3Zw3I_aowU",
            "https://youtu.be/c3Zw3I_aowU?is=abc",
            "youtube.com/watch?t=5&v=c3Zw3I_aowU",
            "https://m.youtube.com/shorts/c3Zw3I_aowU",
            "https://www.youtube.com/live/c3Zw3I_aowU?si=x",
        ):
            with self.subTest(value):
                self.assertEqual(video_id(value), "c3Zw3I_aowU")

    def test_rejects_other_urls(self):
        for value in ("https://example.com/watch?v=c3Zw3I_aowU", "https://youtu.be/", "hello"):
            with self.subTest(value), self.assertRaises(ValueError):
                video_id(value)

    def test_render(self):
        snippets = [NS(text="a\nb", start=5.9), NS(text=" ", start=6), NS(text="c", start=3661)]
        self.assertEqual(render(snippets), "a b\nc\n")
        self.assertEqual(render(snippets, True), "[0:05] a b\n[1:01:01] c\n")

    def test_choose(self):
        auto = NS(language_code="en", is_generated=True)
        human = NS(language_code="en-GB", is_generated=False)
        german = NS(language_code="de", is_generated=False)
        self.assertIs(choose([german, auto, human], ["en"]), human)
        self.assertIs(choose([german, auto], ["en"]), auto)
        self.assertIs(choose([german], ["en"]), german)


if __name__ == "__main__":
    unittest.main()
