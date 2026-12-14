#!/bin/bash
# Установить cron-задание моста Telegram (LITE.HOST, пользователь без root).
# Запуск на хостинге: bash poller-cron.sh
#
# Запуск — сразу Node, без оболочки и flock: замок и ожидание очереди встроены в
# poller.mjs (unix-сокет), поэтому в смене один процесс. Ожидающие запуски не
# копятся: ждут освобождения чуть меньше минуты. UV_THREADPOOL_SIZE=2 ограничивает
# служебные потоки (лимит хостера — 80–224 процесса на аккаунт).
set -e

DIR="$HOME/apps/telegram-poller"
NODE="${NODE:-/opt/alt/alt-nodejs22/root/bin/node}"

mkdir -p "$DIR"
if [ ! -f "$DIR/poller.mjs" ]; then
  echo "сначала положите poller.mjs в $DIR" >&2
  exit 1
fi

CRON=/tmp/telegram-poller.crontab
{
  crontab -l 2>/dev/null | grep -v 'telegram-poller/poller.mjs' | grep -v 'poller\.mjs' || true
  echo "* * * * * exec env UV_THREADPOOL_SIZE=2 $NODE $DIR/poller.mjs >> $DIR/poller.log 2>&1"
} > "$CRON"
crontab "$CRON"
rm -f "$CRON"

echo "--- crontab ---"
crontab -l
