#!/usr/bin/env python3
"""Deploy the PHP app to shared hosting over FTPS or SFTP."""

from __future__ import annotations

import argparse
import ftplib
import os
import posixpath
import re
import ssl
import subprocess
import sys
import tempfile
from pathlib import Path, PurePosixPath


EXCLUDED_DIRECTORIES = {"storage", "tests"}


def validate_remote_dir(value: str) -> str:
    remote_dir = value.strip()
    if not remote_dir or not re.fullmatch(r"[A-Za-z0-9._/-]+", remote_dir):
        raise ValueError("remote-dir must be a relative path containing only letters, digits, '.', '_' or '-'.")
    if any(part in {"", ".", ".."} for part in remote_dir.split("/")):
        raise ValueError("remote-dir must not contain empty, '.' or '..' path segments.")
    return remote_dir


def collect_files(source: Path) -> tuple[list[PurePosixPath], list[tuple[PurePosixPath, Path]]]:
    source = source.resolve(strict=True)
    if not source.is_dir():
        raise ValueError(f"Source is not a directory: {source}")

    directories: list[PurePosixPath] = []
    files: list[tuple[PurePosixPath, Path]] = []
    for path in sorted(source.rglob("*")):
        relative = path.relative_to(source)
        if relative.parts[0] in EXCLUDED_DIRECTORIES:
            continue
        if path.is_symlink():
            raise ValueError(f"Refusing to deploy symlink: {relative.as_posix()}")
        if path.is_dir():
            directories.append(PurePosixPath(relative.as_posix()))
            continue
        if not path.is_file():
            continue
        if path.name == ".env" or (path.name.startswith(".env.") and path.name != ".env.example"):
            continue
        files.append((PurePosixPath(relative.as_posix()), path))

    if not files:
        raise ValueError("No deployable files found.")
    return directories, files


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError(f"Required GitHub Actions secret is missing: {name}")
    return value


def validate_host(host: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9.-]+", host) or host.startswith(".") or host.endswith("."):
        raise ValueError("DEPLOY_HOST must be a hostname or IPv4 address.")
    return host


def ensure_ftp_directory(ftp: ftplib.FTP_TLS, parts: tuple[str, ...]) -> None:
    for part in parts:
        try:
            ftp.cwd(part)
        except ftplib.error_perm:
            ftp.mkd(part)
            ftp.cwd(part)


def deploy_ftps(
    host: str,
    port: int,
    username: str,
    password: str,
    remote_dir: str,
    directories: list[PurePosixPath],
    files: list[tuple[PurePosixPath, Path]],
) -> None:
    context = ssl.create_default_context()
    with ftplib.FTP_TLS(context=context, timeout=30) as ftp:
        ftp.connect(host, port)
        ftp.login(username, password)
        ftp.prot_p()
        ftp.set_pasv(True)
        home = ftp.pwd()

        for directory in sorted(directories, key=lambda item: (len(item.parts), item.as_posix())):
            ftp.cwd(home)
            ensure_ftp_directory(ftp, tuple(remote_dir.split("/")) + directory.parts)

        for relative, local_path in files:
            ftp.cwd(home)
            ensure_ftp_directory(ftp, tuple(remote_dir.split("/")) + relative.parent.parts)
            with local_path.open("rb") as source_file:
                ftp.storbinary(f"STOR {relative.name}", source_file)


def sftp_quote(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def deploy_sftp(
    host: str,
    port: int,
    username: str,
    private_key: str,
    known_hosts: str,
    remote_dir: str,
    directories: list[PurePosixPath],
    files: list[tuple[PurePosixPath, Path]],
) -> None:
    if not known_hosts.strip():
        raise ValueError("SOGOODHOST_SFTP_KNOWN_HOSTS must contain the verified SSH host key.")

    remote_base = PurePosixPath(remote_dir)
    remote_directories: set[PurePosixPath] = set()
    candidates = [remote_base]
    candidates.extend(remote_base / directory for directory in directories)
    candidates.extend(remote_base / relative.parent for relative, _ in files)
    for candidate in candidates:
        for depth in range(1, len(candidate.parts) + 1):
            remote_directories.add(PurePosixPath(*candidate.parts[:depth]))

    with tempfile.TemporaryDirectory(prefix="nova-sftp-deploy-") as temp_dir:
        temp_path = Path(temp_dir)
        key_path = temp_path / "deploy_key"
        known_hosts_path = temp_path / "known_hosts"
        batch_path = temp_path / "commands.sftp"
        key_path.write_text(private_key.rstrip() + "\n", encoding="utf-8")
        key_path.chmod(0o600)
        known_hosts_path.write_text(known_hosts.rstrip() + "\n", encoding="utf-8")
        known_hosts_path.chmod(0o600)

        commands = [
            f"-mkdir {sftp_quote(directory.as_posix())}"
            for directory in sorted(remote_directories, key=lambda item: (len(item.parts), item.as_posix()))
        ]
        commands.extend(
            f"put {sftp_quote(str(local_path.resolve()))} "
            f"{sftp_quote(posixpath.join(remote_dir, relative.as_posix()))}"
            for relative, local_path in files
        )
        batch_path.write_text("\n".join(commands) + "\n", encoding="utf-8")

        subprocess.run(
            [
                "sftp",
                "-b",
                str(batch_path),
                "-i",
                str(key_path),
                "-P",
                str(port),
                "-oBatchMode=yes",
                "-oIdentitiesOnly=yes",
                "-oStrictHostKeyChecking=yes",
                f"-oUserKnownHostsFile={known_hosts_path}",
                f"{username}@{host}",
            ],
            check=True,
        )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--protocol", choices=("ftps", "sftp"), required=True)
    parser.add_argument("--source", default="nova-hosting")
    parser.add_argument("--remote-dir", default=os.environ.get("DEPLOY_REMOTE_DIR", "public_html"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    try:
        host = validate_host(os.environ.get("DEPLOY_HOST", "dry-run.example") if not args.dry_run else "dry-run.example")
        remote_dir = validate_remote_dir(args.remote_dir)
        directories, files = collect_files(Path(args.source))

        if args.dry_run:
            print(f"Dry run: {len(files)} files and {len(directories)} directories -> {remote_dir} ({args.protocol})")
            for relative, _ in files:
                print(relative.as_posix())
            return 0

        port_text = os.environ.get("DEPLOY_PORT", "").strip()
        default_port = "21" if args.protocol == "ftps" else "22"
        port = int(port_text or default_port)
        if not 1 <= port <= 65535:
            raise ValueError("DEPLOY_PORT must be between 1 and 65535.")
        username = required_env("DEPLOY_USERNAME")

        if args.protocol == "ftps":
            deploy_ftps(
                host,
                port,
                username,
                required_env("DEPLOY_PASSWORD"),
                remote_dir,
                directories,
                files,
            )
        else:
            deploy_sftp(
                host,
                port,
                username,
                required_env("DEPLOY_SFTP_PRIVATE_KEY"),
                required_env("DEPLOY_SFTP_KNOWN_HOSTS"),
                remote_dir,
                directories,
                files,
            )
        print(f"Uploaded {len(files)} files to {host}:{remote_dir} over {args.protocol.upper()}.")
        return 0
    except (OSError, ValueError, EOFError, ftplib.Error, subprocess.SubprocessError) as error:
        print(f"Deployment failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
