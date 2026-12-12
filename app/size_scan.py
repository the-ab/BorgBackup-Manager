"""Standalone size worker. All repository I/O, including resolve(), stays here."""

import os
from pathlib import Path
import sys


def directory_size(path: Path) -> int:
    """Return logical file sizes without following symlinks."""
    total = 0
    stack = [path]
    while stack:
        current = stack.pop()
        with os.scandir(current) as entries:
            for entry in entries:
                try:
                    if entry.is_symlink():
                        continue
                    if entry.is_dir(follow_symlinks=False):
                        stack.append(Path(entry.path))
                    elif entry.is_file(follow_symlinks=False):
                        total += entry.stat(follow_symlinks=False).st_size
                except FileNotFoundError:
                    continue
    return total


if __name__ == "__main__":
    root = Path(sys.argv[1]).resolve(strict=True)
    path = Path(sys.argv[2]).resolve(strict=True)
    if path != root and root not in path.parents:
        raise ValueError("Repository path is outside the managed storage root")
    print(directory_size(path))
