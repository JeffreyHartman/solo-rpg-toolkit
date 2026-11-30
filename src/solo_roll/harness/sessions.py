"""What the campaign screen shows: the current session, whether it is open, and the sessions so far.

A session is open when its raw log exists (ADR 0007). No other flag exists.
"""
from typing import Any

from .campaign import CampaignPaths, load_json
from .vault import session_note

__all__ = ["CLOSE_WITHOUT_WRITEUP", "RESUME_SESSION", "START_SESSION", "START_WITHOUT_RECAP", "campaign_screen", "is_open"]

RESUME_SESSION = "resume_session"
START_SESSION = "start_session"
START_WITHOUT_RECAP = "start_without_recap"
CLOSE_WITHOUT_WRITEUP = "close_without_writeup"


def is_open(paths: CampaignPaths, session: int) -> bool:
    return paths.raw_log(session).exists()


def campaign_screen(paths: CampaignPaths, session: int) -> dict[str, Any]:
    """The campaign screen for the campaign at `paths` whose current session is `session`.

    `offers` lists the buttons, each a label and the message type it sends. `sessions`
    lists each session that has a raw log, oldest first, with its session note's vault path or None.
    """
    is_current_open = is_open(paths, session)
    if is_current_open:
        offers = [{"label": f"Resume session {session}", "message": RESUME_SESSION}]
    elif session == 1:
        offers = [{"label": "Start the campaign", "message": START_SESSION}]
    else:
        offers = [
            {"label": "Start a new session", "message": START_SESSION},
            {"label": "Start without recap", "message": START_WITHOUT_RECAP},
        ]
    sessions = []
    for number in range(1, session + 1):
        if not is_open(paths, number):
            continue
        note = session_note(paths, number)
        sessions.append({
            "number": number,
            "note": note.relative_to(paths.vault).as_posix() if note else None,
            "open": number == session,
        })
    return {
        "name": load_json(paths.settings).get("name", paths.root.name),
        "session": session,
        "open": is_current_open,
        "offers": offers,
        "sessions": sessions,
    }
