#!/usr/bin/env python3
"""Store read-only social feed credentials locally without printing them."""

import argparse
import fcntl
import getpass
import json
import os
from pathlib import Path
import re
import stat
import sys
import subprocess
import tempfile
import warnings


def require_private(info, *, directory=False):
    valid_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    expected_mode = 0o700 if directory else 0o600
    if not valid_type or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != expected_mode:
        raise ValueError("The configuration directory and files must be owner-only (0700 and 0600).")


def save_config(directory, platform, credentials, *, weekday=False):
    if weekday:
        if platform != "instagram":
            raise ValueError("Weekday account access is limited to Instagram.")
        credentials = dict(credentials, registration=os.urandom(16).hex())
    directory.mkdir(mode=0o700, exist_ok=True)
    require_private(directory.lstat(), directory=True)
    destination = directory / "following-config.json"
    lock_path = directory / "following-config.lock"
    with os.fdopen(os.open(lock_path, os.O_CREAT | os.O_NOFOLLOW | os.O_RDWR, 0o600), "r+") as lock:
        require_private(os.fstat(lock.fileno()))
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            descriptor = os.open(destination, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except FileNotFoundError:
            raw = None
            config = {}
        else:
            with os.fdopen(descriptor, "rb") as source:
                require_private(os.fstat(source.fileno()))
                raw = source.read(8193)
                if len(raw) > 8192:
                    raise ValueError("Existing configuration exceeds the publisher limit.")
                try:
                    config = json.loads(raw)
                except (UnicodeError, ValueError):
                    raise ValueError("Existing configuration is invalid JSON.") from None
                if not isinstance(config, dict):
                    raise ValueError("Existing configuration is not an object.")
        config[platform] = credentials
        data = (json.dumps(config, indent=2) + "\n").encode()
        if len(data) > 8192:
            raise ValueError("Combined configuration exceeds the publisher limit.")
        switch = directory / "instagram-weekday.json"
        # Never remove the prior activation until the new config has landed.
        # In between replacements, mismatched registrations stop weekday reads.
        replace_private(directory, destination, data)
        if platform == "instagram":
            try:
                if weekday:
                    activation = {"schemaVersion": 1, "registration": credentials["registration"]}
                    replace_private(directory, switch, (json.dumps(activation) + "\n").encode())
                else:
                    switch.unlink(missing_ok=True)
            except OSError:
                if raw is None:
                    destination.unlink(missing_ok=True)
                else:
                    replace_private(directory, destination, raw)
                raise


def replace_private(directory, destination, data):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=directory, prefix=".following-setup-", delete=False) as target:
            temporary = Path(target.name)
            target.write(data)
            target.flush()
            os.fsync(target.fileno())
        os.replace(temporary, destination)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def pause_instagram(directory):
    directory.mkdir(mode=0o700, exist_ok=True)
    require_private(directory.lstat(), directory=True)
    with os.fdopen(os.open(directory / "following-config.lock",
                           os.O_CREAT | os.O_NOFOLLOW | os.O_RDWR, 0o600), "r+") as lock:
        require_private(os.fstat(lock.fileno()))
        fcntl.flock(lock, fcntl.LOCK_EX)
        (directory / "instagram-weekday.json").unlink(missing_ok=True)


def verification_request(payload):
    # Do not put access grants in a URL, command, environment variable or log.
    task = Path(__file__).resolve().with_name("collect-following-feeds.ts")
    try:
        proc = subprocess.run(
            ["node", "--experimental-strip-types", str(task), "--verify-instagram-pipe"],
            timeout=145, capture_output=True, check=True,
            input=json.dumps(payload).encode(),
        )
        if len(proc.stdout) > 512:
            raise ValueError()
        result = json.loads(proc.stdout)
        if not isinstance(result, dict):
            raise ValueError()
    except (OSError, ValueError, subprocess.SubprocessError):
        raise ValueError("The private Instagram check stopped. Check Node and the publisher lock.") from None
    return result


def resolve_professional_account(username, token, handles):
    result = verification_request(dict(username=username, token=token, handles=handles))
    reasons = {
        "authorization": "Meta declined the user grant. Renew access in the correct app.",
        "permissions": "Check all four read scopes in the Meta app and the Page role.",
        "busy": "The digest lock is held. Allow the current collection to finish.",
        "profile": "Check the linked account and each professional username.",
        "rate_limit": "Meta limited the request. No connection was saved.",
        "timeout": "The Meta check exceeded its time limit.",
        "transport": "The connection to Meta did not complete.",
    }
    if (result.get("status") != "verified"
            or not re.fullmatch(r"[0-9]{1,25}", str(result.get("accountId")))
            or not re.fullmatch(r"v[0-9]{1,2}\.0", str(result.get("graphVersion")))
            or type(result.get("funds")) is not int or not 0 <= result["funds"] <= 5):
        raise ValueError(reasons.get(str(result.get("issue")), "Instagram did not return a complete verified panel."))
    return {
        "accountId": str(result["accountId"]), "graphVersion": result["graphVersion"],
        "token": token, "handles": handles,
    }, result["funds"]


ZERNIO_SERVICE = "com.bystayo.daily-consensus.instagram.zernio"


def resolve_zernio(username, handles, reference):
    request = dict(provider="zernio", username=username, handles=handles, keyRef=reference)
    result = verification_request(request)
    reasons = {
        "authorization": "Check the Zernio key in Keychain and the Instagram connection.",
        "permissions": "Check the restricted key and connect Instagram as Read only with analytics.",
        "billing": "Check the free account allowance and parked accounts. No upgrade was made.",
        "busy": "The digest lock is held. Allow the current collection to finish.",
        "profile": "Check Facebook Login, the linked account and every public professional username.",
        "rate_limit": "Zernio limited this read. No connection was saved.",
        "timeout": "The Instagram check exceeded its time limit.",
        "transport": "The connection to Zernio did not complete.",
    }
    fields = {"accountId": r"[0-9a-f]{24}", "profileId": r"[0-9a-f]{24}",
              "platformUserId": r"[0-9]{1,25}", "panel": r"[0-9a-f]{64}"}
    if (result.get("status") != "verified" or result.get("provider") != "zernio"
            or any(not isinstance(result.get(k), str) or not re.fullmatch(pattern, result[k])
                   for k, pattern in fields.items())
            or type(result.get("funds")) is not int or not 0 <= result["funds"] <= 5):
        raise ValueError(reasons.get(str(result.get("issue")), "Instagram did not verify the entire approved panel."))
    return {**request, **{k: result[k] for k in fields}}, result["funds"]


def connect_zernio(directory, weekday):
    if sys.platform != "darwin" or not sys.stdin.isatty() or not sys.stdout.isatty():
        raise ValueError("Open this setup in Terminal on the publisher Mac.")
    directory.mkdir(mode=0o700, exist_ok=True)
    require_private(directory.lstat(), directory=True)
    print("This optional connection uses Zernio. Connect only the approved Instagram account via Facebook Login.")
    print("Use Read only, within your free allowance. Do not connect X, add a card or enable auto top-up.")
    print("Create a profile-restricted read key for accounts and analytics. The key stays in your Mac Keychain.")
    print("Verify only public professional profiles you have permission to analyze. Ten authors per ETF are needed.")
    print("Successful setup replaces any saved Instagram connection. Other platforms are unchanged.")
    if weekday:
        print("The existing weekday reader will use this connection until paused.")
    username = enter("Linked professional Instagram username: ", r"@?[A-Za-z0-9._]{1,30}").lower().removeprefix("@")
    handles = read_handles()
    reference = os.urandom(16).hex()
    binding = ["-a", reference, "-s", ZERNIO_SERVICE]
    print("At the hidden Keychain prompt enter only the dedicated Zernio API key, never a login password.")
    # security prompts on the controlling terminal when -w is last. Never
    # pass a key via a process argument, file, environment or our own logs.
    try:
        subprocess.run(["/usr/bin/security", "add-generic-password", *binding,
                        "-l", "The Daily Consensus Instagram (read only)", "-w"], check=True)
    except (OSError, subprocess.SubprocessError):
        raise ValueError("Keychain did not create the new Instagram binding.") from None
    verified = False
    try:
        credentials, funds = resolve_zernio(username, handles, reference)
        save_config(directory, "instagram", credentials, weekday=weekday)
        verified = True
        return funds
    finally:
        if not verified:
            # Only this run's newly created item, never an existing connection.
            try:
                subprocess.run(["/usr/bin/security", "delete-generic-password", *binding],
                               check=True, capture_output=True, timeout=10)
            except (OSError, subprocess.SubprocessError):
                print("Check the new unused Instagram entry in Keychain Access.", file=sys.stderr)


def read_handles():
    handles = [item.strip().lower().removeprefix("@") for item in input(
        "Approved public professional handles, comma-separated (1 to 20): "
    ).split(",")]
    if not 1 <= len(handles) <= 20 or len(set(handles)) != len(handles) or any(
        not re.fullmatch(r"[a-z0-9._]{1,30}", handle) for handle in handles
    ):
        raise ValueError("Enter 1–20 distinct public professional account handles.")
    return handles


def enter(label, pattern, secret=False):
    value = (getpass.getpass(label) if secret else input(label)).strip()
    if not re.fullmatch(pattern, value):
        raise ValueError("Invalid " + label.partition(":")[0] + ". Setup was stopped.")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=("x", "x-public", "instagram"))
    parser.add_argument("--discover", action="store_true", help="Match a linked professional account and verify every profile.")
    parser.add_argument("--weekday", action="store_true", help="Opt into read-only checks in the existing weekday collection.")
    parser.add_argument("--zernio", action="store_true", help="Use a dedicated read-only key in macOS Keychain.")
    parser.add_argument("--pause", action="store_true", help="Stop weekday reads without touching saved platform settings.")
    args = parser.parse_args()
    if ((args.weekday or args.discover or args.pause) and args.platform != "instagram"
            or (args.weekday or args.zernio) and not args.discover or args.pause and (args.weekday or args.discover)):
        parser.error("Instagram accepts --discover [--zernio] [--weekday] or --pause.")
    directory = Path(__file__).resolve().parents[1] / ".editorial"
    if args.pause:
        try:
            pause_instagram(directory)
        except (OSError, ValueError):
            print("Could not verify the owner directory. Check weekday authorization.", file=sys.stderr)
            return 2
        print("Weekday Instagram reads paused. Manual settings are unchanged.")
        return 0
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        print("Open an interactive Terminal to enter credentials privately.", file=sys.stderr)
        return 2

    print("Paste only developer credentials into the hidden prompts. Login passwords are entered on the platform itself.")
    key = r"[!-~]{1,2048}"
    number = r"[0-9]{1,25}"
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            if args.zernio:
                eligible = connect_zernio(directory, args.weekday)
            elif args.platform == "x":
                credentials = {
                    "userId": enter("X numeric user ID: ", number),
                    "apiKey": enter("OAuth 1.0a app API key: ", key, secret=True),
                    "apiSecret": enter("OAuth 1.0a app API key secret: ", key, secret=True),
                    "accessToken": enter("Read-only user access token: ", key, secret=True),
                    "accessSecret": enter("Read-only user access token secret: ", key, secret=True),
                }
            elif args.platform == "x-public":
                credentials = {"bearerToken": enter("X app bearer token: ", key, secret=True)}
            elif args.discover:
                print("Use a Facebook user grant for the Meta app linked to your professional Instagram account.")
                print("Read scopes are pages_show_list, pages_read_engagement, instagram_basic and instagram_manage_insights.")
                print("If a Page role came from Business Manager, Meta also requires ads_read or an existing ads_management grant.")
                print("Use only accounts approved for private analysis. This checks the selected profiles once now.")
                if args.weekday:
                    print("On success the existing weekday harvest will read only these profiles. No X requests or publishing.")
                print("A full sample needs ten different authors per ETF. The account check can pass with fewer.")
                username = enter("Your linked professional Instagram username: ", r"@?[A-Za-z0-9._]{1,30}")
                handles = read_handles()
                credentials, eligible = resolve_professional_account(
                    username.lower().removeprefix("@"), enter("Meta user access token: ", key, secret=True), handles)
            else:
                credentials = {
                    "graphVersion": enter("Meta Graph API version (vNN.0): ", r"v[0-9]{1,2}\.0"),
                    "accountId": enter("Linked Instagram professional account ID: ", number),
                    "token": enter("Meta user access token: ", key, secret=True),
                }
                credentials["handles"] = read_handles()
        section = "xPublic" if args.platform == "x-public" else args.platform
        if not args.zernio:
            save_config(directory, section, credentials, weekday=args.weekday)
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return 2
    except (OSError, EOFError, KeyboardInterrupt, getpass.GetPassWarning):
        print("Setup stopped. Check the private directory and interactive Terminal.", file=sys.stderr)
        return 2
    if args.discover:
        print(f"Verified every configured Instagram profile. {eligible} of five ETFs met the author minimum.")
        print("Weekday Instagram reads enabled." if args.weekday else "Manual access only.")
    else:
        print("Saved the local credentials. The platform API has not been called.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
