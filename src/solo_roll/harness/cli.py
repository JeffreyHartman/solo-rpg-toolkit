"""solo-harness: create a demo campaign, or serve a campaign to the browser.

With no subcommand, `solo-harness` runs `serve`.
"""
import argparse
import json
import os
import random
import socket
import sys
from collections.abc import Callable, Mapping
from pathlib import Path

from ..rng import RandomDice, ScriptedDice
from .campaign import CampaignPaths, create_campaign
from .demo import DEMO_MAP, DEMO_MAPS, DEMO_PARTY, DEMO_START
from .engine import open_campaign
from .errors import HarnessError, UserConfigError
from .library import Library
from .. import OSE_DATA_DIR
from ..flextale_import import default_output_dir
from .books import BookShelf
from .plugins import builtin_importers, builtin_plugins
from .plugins.ose import OsePlugin
from .registry import PluginFactory
from .rulebook import default_rules_dir
from .userconfig import config_file, save_campaigns, saved_campaigns

__all__ = ["main", "lan_ip"]

DEFAULT_PORT = 8765
BIND_HOST = "0.0.0.0"
DEFAULT_CAMPAIGNS = "~/solo-campaigns"
SUBCOMMANDS = ("serve", "demo")


def lan_ip() -> str:
    """Return the address of the interface that routes off this machine."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            # A UDP connect sends no packet; it only picks the outgoing interface.
            probe.connect(("10.255.255.255", 1))
            return probe.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def _uvicorn_run(app, host: str, port: int) -> None:
    import uvicorn

    uvicorn.run(app, host=host, port=port)


def _load_script(args) -> dict:
    if not args.script:
        raise HarnessError("--referee scripted needs --script FILE")
    path = Path(args.script)
    try:
        script = json.loads(path.read_text())
    except OSError as exc:
        raise HarnessError(f"cannot read script file {path}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise HarnessError(f"script file {path} is not valid JSON: {exc}") from exc
    if not isinstance(script, dict):
        raise HarnessError(f"script file {path} must be a JSON object")
    dice = script.get("dice")
    if dice is not None and not (isinstance(dice, list) and all(type(d) is int for d in dice)):
        raise HarnessError(f"script file {path}: 'dice' must be a list of integers")
    if not isinstance(script.get("referee", []), list):
        raise HarnessError(f"script file {path}: 'referee' must be a list of turns")
    return script


def _campaigns_folder(config: Path, prompt: Callable[[str], str] | None, home: Path) -> Path:
    """The saved campaigns folder; with none saved, ask with `prompt`, make the folder, and save it."""
    saved = saved_campaigns(config)
    if saved is not None:
        return saved
    if prompt is None:
        raise HarnessError(
            "no campaigns folder is saved yet: run solo-harness serve --campaigns DIR once to choose one"
        )
    try:
        answer = prompt(f"Where do you want to keep your campaigns? [{DEFAULT_CAMPAIGNS}] ").strip()
    except EOFError as exc:
        raise HarnessError("no campaigns folder chosen: run solo-harness serve --campaigns DIR") from exc
    folder = _user_path(answer or DEFAULT_CAMPAIGNS, home)
    _make_folder(folder)
    save_campaigns(config, folder)
    print(f"Saved {folder} as your campaigns folder in {config}.", flush=True)
    return folder


def _make_folder(folder: Path) -> None:
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise UserConfigError(f"cannot use {folder} as the campaigns folder: {exc}") from exc


def _user_path(text: str, home: Path) -> Path:
    if text == "~" or text.startswith("~/"):
        return home / text[2:]
    return Path(text).absolute()


def _serve(
    args, run: Callable, find_ip: Callable[[], str], plugins: Mapping[str, PluginFactory], web_dist: Path,
    rules_dir: Path, books: BookShelf, home: Path, save_to: Path | None = None,
) -> int:
    """Serve the campaign and the campaigns folder of `args`, and save the folder to `save_to` once all checks pass."""
    from .server import create_app

    script = _load_script(args) if args.referee == "scripted" else {}
    turns = script.get("referee", [])

    def make_referee(engine, paths):
        if args.referee == "scripted":
            from .referee.scripted import ScriptedReferee, turns_from_json

            return ScriptedReferee(engine, paths, turns_from_json(turns))
        if args.referee != "sdk":
            return None
        from .referee import sdk

        for key in ("model", "effort"):
            if getattr(args, key) is not None:
                engine.change_setting("referee", key, getattr(args, key))
        chosen = engine.settings()["referee"]
        return sdk.AgentSdkReferee(engine, paths, model=chosen["model"], effort=chosen["effort"])

    seeds = random.Random(args.seed)

    scripted_dice = ScriptedDice(script["dice"]) if "dice" in script else None

    def dice():
        if scripted_dice is not None:
            return scripted_dice
        return RandomDice(seed=seeds.getrandbits(64))

    engine = referee = library = None
    if args.campaign:
        engine = open_campaign(Path(args.campaign), dice(), plugins, rules_dir)
        referee = make_referee(engine, CampaignPaths(Path(args.campaign)))
    if args.campaigns:
        campaigns = Path(args.campaigns).absolute()
        _make_folder(campaigns)
        library = Library(campaigns, plugins, dice=dice, referee_factory=make_referee, rules_dir=rules_dir)
        if save_to is not None:
            save_campaigns(save_to, campaigns)
    print(f"Harness for {args.campaign or args.campaigns}: http://{find_ip()}:{args.port}/", flush=True)
    app = create_app(engine, web_dist=web_dist, referee=referee, library=library, books=books, home=home)
    run(app, host=BIND_HOST, port=args.port)
    return 0


def _demo(args, plugins: Mapping[str, PluginFactory]) -> int:
    """Create the demo campaign: OSE with FlexTale, or `--ruleset` alone."""
    if args.ruleset == "ose":
        names, settings = ["ose", "flextale"], OsePlugin.campaign_settings
    elif args.ruleset in plugins and plugins[args.ruleset]().kind == "ruleset":
        names, settings = [args.ruleset], getattr(plugins[args.ruleset](), "campaign_settings", {})
    else:
        raise HarnessError(f"no ruleset '{args.ruleset}'")
    root = create_campaign(
        Path(args.campaign), plugins=names, map_data=DEMO_MAP, start=DEMO_START, party=DEMO_PARTY, settings=settings,
        extra_maps=DEMO_MAPS,
    )
    print(f"Demo campaign created at {root}. Run: solo-harness serve {root}")
    return 0


def main(
    argv: list[str] | None = None,
    run: Callable | None = None,
    lan_ip: Callable[[], str] = lan_ip,
    env: Mapping[str, str] | None = None,
    home: Path | None = None,
    prompt: Callable[[str], str] | None = None,
) -> int:
    """Run `solo-harness` with `argv`; `prompt` asks the user a question, or is None when stdin is no terminal.

    `prompt` defaults to `input` when `argv` is None and stdin is a terminal.
    """
    if argv is None:
        argv = sys.argv[1:]
        if prompt is None and sys.stdin.isatty():
            prompt = input
    if not argv or argv[0] not in (*SUBCOMMANDS, "-h", "--help"):
        argv = ["serve", *argv]
    parser = argparse.ArgumentParser(prog="solo-harness", description="With no subcommand, runs serve.")
    sub = parser.add_subparsers(dest="command", required=True)
    serve = sub.add_parser(
        "serve", help="serve a campaign on the LAN (the default subcommand)",
        description="Serve one campaign folder, or a folder of campaigns. With neither, serve the saved "
                    "campaigns folder; with none saved, ask for one in a terminal and save it.",
    )
    serve.add_argument("campaign", nargs="?",
                       help="a campaign folder to open at start; it does not change the saved campaigns folder")
    serve.add_argument("--campaigns", default=None,
                       help="a folder of campaigns: the browser can create and open campaigns in it. "
                            "It is saved as the default for the next serve, in "
                            "$XDG_CONFIG_HOME/solo-rpg-toolkit/harness.json "
                            "(default: ~/.config/solo-rpg-toolkit/harness.json)")
    serve.add_argument("--port", type=int, default=DEFAULT_PORT)
    serve.add_argument("--seed", type=int, default=None,
                       help="seed for the dice; each opened campaign draws its own dice seed from it")
    serve.add_argument("--web-dist", default=None, help="built web app folder (default: web/dist in this checkout)")
    serve.add_argument("--referee", choices=["sdk", "none", "scripted"], default="sdk",
                       help="sdk: Claude through the Agent SDK on your plan; none: no Referee; "
                            "scripted: the turns of --script, for tests")
    serve.add_argument("--script", default=None,
                       help='JSON {"dice": [...], "referee": [[{"say": text} | {"call": {tool, input}} | '
                            '{"pause": seconds} | {"fail": error}, ...], ...]}: '
                            "fixed dice for every campaign, and one list of steps per Referee turn")
    serve.add_argument("--rules", default=None,
                       help="the rules library: one folder of markdown for each plugin "
                            "(default: $XDG_DATA_HOME/solo-rpg-toolkit/rules, or ~/.local/share/solo-rpg-toolkit/rules)")
    serve.add_argument("--test-importers", action="store_true", help=argparse.SUPPRESS)
    serve.add_argument("--model", default=None, help="set the campaign's Referee model (default: keep it)")
    serve.add_argument("--effort", default=None, help="set the campaign's Referee effort (default: keep it)")
    demo = sub.add_parser("demo", help="create a campaign with a small hand-made map")
    demo.add_argument("campaign")
    demo.add_argument("--ruleset", default="ose", help="the ruleset by name (default: ose, with the FlexTale generator)")
    args = parser.parse_args(argv)

    try:
        env = os.environ if env is None else env
        home = home or Path.home()
        flextale_data = default_output_dir(env, home)
        plugins = builtin_plugins(flextale_data, OSE_DATA_DIR)
        if args.command == "serve":
            config = config_file(env, home)
            save_to = config if args.campaigns else None
            if not args.campaigns and not args.campaign:
                args.campaigns = str(_campaigns_folder(config, prompt, home))
            web_dist = Path(args.web_dist) if args.web_dist else Path(__file__).resolve().parents[3] / "web" / "dist"
            rules_dir = Path(args.rules) if args.rules else default_rules_dir(env, home)
            books = BookShelf(builtin_importers(rules_dir, flextale_data), config, show_hidden=args.test_importers)
            return _serve(args, run or _uvicorn_run, lan_ip, plugins, web_dist, rules_dir, books, home, save_to)
        return _demo(args, plugins)
    except ImportError as exc:
        print(f"solo-harness needs the harness extra ({exc.name} is missing): "
              "uv tool install --editable '.[harness]'", file=sys.stderr)
        return 1
    except HarnessError as exc:
        print(f"solo-harness: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
