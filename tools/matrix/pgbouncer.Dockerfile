# PgBouncer built from the upstream release tarball, as research/fs-19 did. tools/matrix/run.ts downloads the
# tarball, checks its sha256 and passes the base image of targets.json. Only the binary is built.
ARG BASE
FROM ${BASE}
ARG APT_PROXY=""
COPY ca.crt /ca.crt
RUN if [ -n "$APT_PROXY" ]; then sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources; \
      printf 'Acquire::https::Proxy "%s";\nAcquire::https::CaInfo "/ca.crt";\n' "$APT_PROXY" > /etc/apt/apt.conf.d/99proxy; fi \
 && apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev make libevent-dev libssl-dev pkg-config libc-ares-dev ca-certificates \
 && rm -f /etc/apt/apt.conf.d/99proxy
COPY pgbouncer.tar.gz /src.tgz
RUN mkdir /src && tar xzf /src.tgz -C /src --strip-components=1 && cd /src \
 && ./configure --prefix=/opt/pgbouncer --with-cares >/dev/null && make -j4 pgbouncer >/dev/null && install -D pgbouncer /opt/pgbouncer/bin/pgbouncer
ENTRYPOINT ["/opt/pgbouncer/bin/pgbouncer"]
