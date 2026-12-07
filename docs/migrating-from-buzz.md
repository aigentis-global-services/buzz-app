# Moving from Buzz to Colmenis

Colmenis is a separate app from Block's Buzz. If you use Buzz today, you install
Colmenis by hand, and it starts empty. Bring your identity over with your
private key (nsec). Nothing else carries over.

## Why Buzz can't update to Colmenis

Buzz only installs updates signed with Block's updater key and served from
Block's feeds. Colmenis builds are signed with a different key and served from
Colmenis feeds (see [Desktop releases](releases.md)). Buzz rejects them, so no
Buzz install will ever become Colmenis by itself. The reverse also holds:
Colmenis never installs a Buzz update.

## What carries over

| What | Carried over? | How to get it back |
| --- | --- | --- |
| Identity (your Nostr key) | No | Import your nsec (below) |
| Messages and channels | Not stored by the app; they live on each community's relay | Add the community again; what you see depends on that relay |
| Saved communities | No | Add each community again |
| Agents, their settings and secrets | No | Set them up again in Colmenis |
| Settings, window state, drafts and other local data | No | Set them again |

Colmenis uses the application identifier `com.colmenis.buzz.desktop`, while
Buzz uses `xyz.block.buzz.desktop`. That identifier names the app's data
folders and its secure-storage (keychain) entries, so Colmenis never sees
Buzz's data. Colmenis reads nothing Buzz saved. The only earlier data it can
import comes from the much older Buzz Classic app (`xyz.block.buzz.app`), not
from current Buzz.

Buzz and Colmenis are separate apps, so both can be installed at the same time.
Installing Colmenis doesn't change or delete anything Buzz saved. Both apps
open `buzz://` links, so while both are installed, the system may open a link
in either one.

## Move your identity

Your nsec is your account. Anyone who has it can act as you, so never paste it
into chat, email, a ticket or an AI tool, and never send it to anyone,
including support.

1. In **Buzz**, open **Settings → Identity**, then **Reveal** or **Copy** your
   private key. It starts with `nsec1`.
2. Install Colmenis and open it.
3. On the identity screen, choose **Use an existing key**, paste the nsec into
   **Private key (nsec)** and continue.
4. Clear the clipboard, or copy something else over it.
5. Check that the public key Colmenis shows matches the one Buzz showed.

If you choose **Create a new identity**, you get a new account with no link to
your Buzz identity. People and channels will not recognize it as you.

## After you move

- Join your communities again, then check that your channels and messages are
  there.
- Set your agents up again. Their keys and environment secrets were saved in
  Buzz's secure storage and do not move.
- Keep Buzz until you've confirmed everything above. To remove it, quit it and
  uninstall it normally. Uninstalling Buzz doesn't affect Colmenis.

## Installing Colmenis on macOS and Windows

Colmenis builds are not yet notarized by Apple or signed with a Windows
code-signing certificate. macOS Gatekeeper and Windows SmartScreen may warn
before the first launch. Only install Colmenis from the official Colmenis
download page or releases.
