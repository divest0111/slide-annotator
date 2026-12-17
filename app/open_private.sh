#!/bin/sh
# macOS counterpart of open_private.cmd / open_private.ps1.
# Open a URL in a private (incognito) window of the default browser.
# Used for the Claude sign-in: a private window has no account already signed in,
# so the user can pick the right account. Called by "claude auth login" through BROWSER.
#   open_private.sh <url> [--dry-run]
url="$1"
[ -n "$url" ] || { echo "usage: open_private.sh <url> [--dry-run]" >&2; exit 2; }

# Bundle id and location of the app that opens https links.
default_browser() {
    osascript -l JavaScript -e '
ObjC.import("AppKit");
var u = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://claude.ai"));
u.isNil() ? "" : ($.NSBundle.bundleWithURL(u).bundleIdentifier.js + "\t" + u.path.js);' 2>/dev/null
}

private_flag() {
    case "$1" in
        com.google.Chrome*|com.brave.Browser*|com.vivaldi.Vivaldi*|org.chromium.Chromium) echo "--incognito" ;;
        com.microsoft.edgemac*) echo "--inprivate" ;;
        com.operasoftware.Opera*) echo "--private" ;;
        org.mozilla.firefox*) echo "-private-window" ;;
    esac
}

info=$(default_browser)
bundle=${info%%	*}
app=${info#*	}
flag=$(private_flag "$bundle")

if [ -z "$flag" ]; then
    # Safari and unknown browsers cannot be asked for a private window: use another one if installed.
    for candidate in "Google Chrome:--incognito" "Brave Browser:--incognito" \
                     "Microsoft Edge:--inprivate" "Firefox:-private-window"; do
        name=${candidate%%:*}
        if [ -d "/Applications/$name.app" ]; then
            app="/Applications/$name.app"
            flag=${candidate#*:}
            break
        fi
    done
fi

if [ "$2" = "--dry-run" ]; then
    echo "${app:-open} ${flag} ${url}"
    exit 0
fi
if [ -n "$flag" ]; then
    # -n starts a new instance, which hands the URL to a browser that is already running.
    open -na "$app" --args "$flag" "$url"
else
    open "$url"        # last resort: a normal window
fi
