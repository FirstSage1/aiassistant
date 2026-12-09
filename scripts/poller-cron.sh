#!/bin/bash
# Установить cron-задание моста Telegram (LITE.HOST, пользователь без root).
# Запуск на хостинге: bash poller-cron.sh
set -e

DIR="$HOME/apps/telegram-poller"
NODE="${NODE:-/opt/alt/alt-nodejs22/root/bin/node}"

mkdir -p "$DIR"
if [ ! -f "$DIR/poller.mjs" ]; then
  echo "сначала положите poller.mjs в $DIR" >&2
  exit 1
fi

CRON=/tmp/telegram-poller.crontab
cat > "$CRON" <<EOF
* * * * * /usr/bin/flock -n $DIR/poller.lock $NODE $DIR/poller.mjs >> $DIR/poller.log 2>&1
EOF
crontab "$CRON"
rm -f "$CRON"

echo "--- crontab ---"
crontab -l
