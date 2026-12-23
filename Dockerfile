FROM python:3.13.18-slim-trixie@sha256:608ead88b4be5e5f73e861b3fc7cc07076c9565a907051140a252e4d7be36534 AS python-base

FROM python-base AS python-dependencies
WORKDIR /build
COPY requirements.txt docker/requirements-armhf-build.txt ./
RUN if [ "$(dpkg --print-architecture)" = armhf ]; then \
        apt-get update -o APT::Update::Error-Mode=any \
        && apt-get install -y --no-install-recommends build-essential libffi-dev \
        && python -m pip install --no-cache-dir --require-hashes --only-binary=:all: -r requirements-armhf-build.txt \
        && python -m pip install --no-cache-dir --require-hashes --no-build-isolation --ignore-installed --prefix=/install -r requirements.txt; \
    else \
        python -m pip install --no-cache-dir --require-hashes --only-binary=:all: --prefix=/install -r requirements.txt; \
    fi

FROM python-base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    BBM_DATA_DIR=/data

COPY docker/the-ab-archive-keyring.asc /etc/apt/keyrings/the-ab-borgbackup.asc

RUN apt-get update -o APT::Update::Error-Mode=any \
    && apt-get upgrade -y \
    && printf '%s\n' 'deb [signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] https://deb.debian.org/debian trixie-backports main' \
        > /etc/apt/sources.list.d/bbm-openssh.list \
    && borg_package=borgbackup \
    && case "$(dpkg --print-architecture)" in \
        amd64|arm64|armhf) \
            chmod 0644 /etc/apt/keyrings/the-ab-borgbackup.asc \
            && printf '%s\n' 'deb [signed-by=/etc/apt/keyrings/the-ab-borgbackup.asc] https://the-ab.github.io/deb/ stable borgbackup' \
                > /etc/apt/sources.list.d/the-ab-borgbackup.list \
            && apt-get update -o APT::Update::Error-Mode=any \
            && package_version="$(apt-cache madison borgbackup | awk '($5 == "https://the-ab.github.io/deb" || $5 == "https://the-ab.github.io/deb/") && $6 == "stable/borgbackup" {print $3; exit}')" \
            && test -n "$package_version" \
            && borg_package="borgbackup=$package_version" ;; \
        *) echo "Using Debian BorgBackup on $(dpkg --print-architecture)" && apt-get update -o APT::Update::Error-Mode=any ;; \
    esac \
    && apt-get install -y --no-install-recommends \
        openssh-client/trixie-backports openssh-server/trixie-backports \
        openssh-common/trixie-backports openssh-sftp-server/trixie-backports \
        openssl "$borg_package" fuse3 python3-pyfuse3 util-linux tzdata \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' openssh-client)" ge 1:10.4p1-1 \
    && rm -f /etc/apt/sources.list.d/bbm-openssh.list /etc/ssh/ssh_host_*_key /etc/ssh/ssh_host_*_key.pub \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libc6)" ge 2.41-12+deb13u6 \
    && borg_version="$(borg --version 2>/dev/null | sed -n 's/.*\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\).*/\1/p' | head -n1)" \
    && test -n "$borg_version" \
    && dpkg --compare-versions "$borg_version" ge 1.4.5 \
    && dpkg --compare-versions "$borg_version" lt 2.0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=python-dependencies /install/ /usr/local/
# Validate the installed environment, then remove build-only package tooling.
RUN python -m pip check \
    && python -m pip uninstall -y pip \
    && rm -rf /usr/local/lib/python3.13/ensurepip
COPY VERSION ./
COPY README.md INSTALLATION.md RELEASE_NOTES.md RELEASE_NOTES.de.md ./
COPY LICENSE NOTICE SECURITY.md CONTRIBUTING.md THIRD-PARTY-NOTICES.md ./
COPY README.de.md INSTALLATION.de.md SECURITY.de.md CONTRIBUTING.de.md THIRD-PARTY-NOTICES.de.md ./
COPY app ./app
COPY docker/entrypoint.sh /usr/local/bin/bbm-entrypoint
COPY docker/borg-serve.sh /usr/local/bin/bbm-borg-serve
COPY docker/sshd_config /etc/ssh/sshd_config

RUN groupadd --gid 1000 borg \
    && useradd --uid 1000 --gid borg --home-dir /repositories --shell /bin/sh borg \
    && passwd -d borg \
    && mkdir -p /data /repositories /archive-mounts /run/sshd \
    && printf '%s\n' 'user_allow_other' > /etc/fuse.conf \
    && chmod 644 /etc/fuse.conf \
    && chmod -R a+rX /app \
    && chmod 755 /usr/local/bin/bbm-entrypoint /usr/local/bin/bbm-borg-serve

EXPOSE 8443 2222
ENTRYPOINT ["/usr/local/bin/bbm-entrypoint"]
