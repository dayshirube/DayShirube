"""Workspace language codes and AI instructions shared by the server and agents."""

NAMES = {
    "ja": "Japanese", "en": "English", "zh-Hans": "Simplified Chinese",
    "zh-Hant": "Traditional Chinese", "ko": "Korean", "vi": "Vietnamese",
    "es": "Spanish", "pt-BR": "Brazilian Portuguese", "de": "German", "fr": "French",
}


def reply_instruction(language):
    name = NAMES.get(language, "Japanese")
    return (f"Reply in {name} by default, including headings, questions, choices and tool descriptions. "
            "Keep task titles and file names unchanged. Follow explicit requests to use another language.")
