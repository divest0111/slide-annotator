#!/bin/bash
# Remove the speech service completely. Run as root:  bash /opt/seda-asr/uninstall.sh
# Everything the installation created is listed in /opt/seda-asr/MANIFEST.txt.
set -u
export PATH=$PATH:/usr/sbin:/sbin
[ "$(id -u)" = 0 ] || { echo "請用 root 執行。"; exit 1; }
uid=$(id -u sedaasr 2>/dev/null)
echo "停止並移除服務…"
systemctl stop seda-asr 2>/dev/null
systemctl disable seda-asr 2>/dev/null
rm /etc/systemd/system/seda-asr.service 2>/dev/null
systemctl daemon-reload
systemctl reset-failed seda-asr 2>/dev/null
pkill -u sedaasr 2>/dev/null; sleep 1
echo "移除服務帳號…"
getent passwd sedaasr >/dev/null && userdel sedaasr
getent group sedaasr >/dev/null && groupdel sedaasr
echo "移除檔案…"
cd / && rm -r /opt/seda-asr
echo "檢查有沒有殘留："
left=0
[ -e /opt/seda-asr ] && { echo "  還在：/opt/seda-asr"; left=1; }
[ -e /etc/systemd/system/seda-asr.service ] && { echo "  還在：systemd 設定"; left=1; }
[ -e /etc/systemd/system/multi-user.target.wants/seda-asr.service ] && { echo "  還在：開機啟動連結"; left=1; }
getent passwd sedaasr >/dev/null && { echo "  還在：帳號 sedaasr"; left=1; }
getent group sedaasr >/dev/null && { echo "  還在：群組 sedaasr"; left=1; }
[ -n "$uid" ] && pgrep -U "$uid" >/dev/null 2>&1 && { echo "  還在：服務的程序"; left=1; }
[ $left = 0 ] && echo "  沒有殘留，已完全移除。"
