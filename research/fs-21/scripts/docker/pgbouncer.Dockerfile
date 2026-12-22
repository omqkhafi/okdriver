# Copied from research/fs-06/scripts/docker/pgbouncer.Dockerfile; the apt proxy is a build arg here (fs-06 had a fixed port).
# Build: docker build --network host --build-arg APT_PROXY=$HTTPS_PROXY -f scripts/docker/pgbouncer.Dockerfile -t fs21/pgbouncer:1.26.1 work/build
FROM debian:trixie-slim
ARG APT_PROXY
COPY ca.crt /ca.crt
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
 && printf 'Acquire::https::Proxy "%s";\nAcquire::https::CaInfo "/ca.crt";\n' "$APT_PROXY" > /etc/apt/apt.conf.d/99proxy \
 && apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev make libevent-dev libssl-dev pkg-config libc-ares-dev ca-certificates \
 && rm -f /etc/apt/apt.conf.d/99proxy
COPY pgbouncer-1.26.1.tar.gz /src.tgz
RUN mkdir /src && tar xzf /src.tgz -C /src --strip-components=1 && cd /src \
 && ./configure --prefix=/opt/pgbouncer --with-cares >/dev/null && make -j4 pgbouncer >/dev/null && install -D pgbouncer /opt/pgbouncer/bin/pgbouncer \
 && /opt/pgbouncer/bin/pgbouncer --version
EXPOSE 6432
ENTRYPOINT ["/opt/pgbouncer/bin/pgbouncer"]
