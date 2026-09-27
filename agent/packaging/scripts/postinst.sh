#!/bin/sh
set -e
if [ "$1" = "configure" ] || [ "$1" = "abort-upgrade" ] || [ -z "$1" ]; then
	install -d -m 0700 /var/lib/etap-agent
	if [ -d /run/systemd/system ]; then
		systemctl daemon-reload >/dev/null 2>&1 || true
		systemctl enable etap-agent.service >/dev/null 2>&1 || true
		systemctl restart etap-agent.service >/dev/null 2>&1 || true
	fi
fi
exit 0
