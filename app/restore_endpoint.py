"""SSH transport endpoints independent of Borg's repository location."""

import ipaddress
import re
from urllib.parse import urlsplit


# Keep this non-secret setting in the repository's existing JSON field. It
# must never become part of the environment passed to Borg or SSH.
SSH_ADDRESSES_KEY = "BBM_EXTERNAL_SSH_ADDRESSES"
DEVICE_ENDPOINTS_KEY = "BBM_EXTERNAL_SSH_ENDPOINTS"
BACKUP_ENDPOINT_KEY = "BBM_BACKUP_SSH_ENDPOINT"
RESTORE_ENDPOINT_KEY = "BBM_RESTORE_SSH_ENDPOINT"


def parse_managed_endpoint(value: str) -> tuple[str, int | None]:
    """Accept an IP or DNS name, with brackets for IPv6 and an optional port."""
    match = re.fullmatch(r"(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?", value)
    if not match:
        raise ValueError("Expected a hostname, IPv4 address or [IPv6] with an optional SSH port")
    host, port_text = match.groups()
    if host.startswith("["):
        host = str(ipaddress.IPv6Address(host[1:-1]))
    elif re.fullmatch(r"[0-9.]+", host):
        host = str(ipaddress.IPv4Address(host))
    elif len(host) > 253 or not all(
        re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?", label)
        for label in host.split(".")
    ):
        raise ValueError("Invalid SSH hostname")
    port = int(port_text) if port_text else None
    if port is not None and not 1 <= port <= 65535:
        raise ValueError("SSH port must be between 1 and 65535")
    return host, port


def ssh_authority(location: str) -> tuple[str, int]:
    """Original host for known_hosts, including Borg's user@host:path syntax."""
    original = urlsplit(location)
    if original.scheme == "ssh" and original.hostname:
        alias = original.hostname
        port = original.port if original.port is not None else 22
    else:
        match = re.fullmatch(r"[^/@:]+@([a-zA-Z0-9._-]+):.+", location)
        if not match:
            raise ValueError("Expected an SSH repository URL")
        alias, port = match[1].lower(), 22
    if not re.fullmatch(r"[a-zA-Z0-9._:-]+", alias) or not port:
        raise ValueError("Invalid repository SSH host or port")
    return alias, port


def managed_ssh_options(location: str, endpoint: str) -> str:
    """Route to another listener while retaining the original known_hosts pin."""
    host, port = parse_managed_endpoint(endpoint)
    alias, original_port = ssh_authority(location)
    if original_port != 22:
        alias = f"[{alias}]:{original_port}"
    return (
        f"-F /dev/null -o HostName={host} -o Port={port or original_port} "
        f"-o HostKeyAlias={alias} -o GlobalKnownHostsFile=/dev/null"
    )
