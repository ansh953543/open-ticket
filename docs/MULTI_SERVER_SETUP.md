# Multi-server ticket configuration

Open Ticket keeps the existing `config/general.jsonc` and `config/options.jsonc` as the shared defaults and uses `config/guilds.json` for server-specific staff roles and category IDs.

The primary server configured by `serverId` keeps its existing option staff roles and open/closed/backup category settings unless an explicit override is supplied.

For every additional server, add a guild entry to `config/guilds.json`. Example:

```json
{
  "guilds": {
    "YOUR_GUILD_ID": {
      "globalAdmins": ["YOUR_ADMIN_ROLE_ID"],
      "permissions": {
        "clear": "YOUR_ADMIN_ROLE_ID",
        "close": "admin",
        "delete": "admin"
      },
      "ticketOptions": {
        "support": {
          "admins": ["YOUR_SUPPORT_ROLE_ID"],
          "readonlyAdmins": ["YOUR_READ_ONLY_ROLE_ID"],
          "categoryId": "YOUR_OPEN_TICKETS_CATEGORY_ID"
        }
      },
      "roleOptions": {
        "member-roles": {
          "roles": ["YOUR_MEMBER_ROLE_ID"],
          "removeRolesOnAdd": []
        }
      },
      "logs": {
        "channelId": "YOUR_LOGS_CHANNEL_ID"
      },
      "transcripts": {
        "channelId": "YOUR_TRANSCRIPTS_CHANNEL_ID"
      },
      "ticketSystem": {
        "closedCategory": {
          "enabled": true,
          "categoryId": "YOUR_CLOSED_CATEGORY_ID"
        },
        "backupCategory": {
          "enabled": false,
          "categoryId": ""
        },
        "claimedCategories": []
      }
    }
  }
}
```

## Fields

- `globalAdmins`: role IDs with server-wide ticket staff access in that guild.
- `permissions`: optional command permission overrides keyed by permission name, using `none`, `everyone`, `admin`, or a role ID. Unspecified permissions use the shared defaults.
- `ticketOptions`: overrides keyed by the option ID from `config/options.jsonc`.
- `admins`: staff roles for that ticket option in this guild.
- `readonlyAdmins`: read-only staff roles for that option in this guild.
- `categoryId`: open-ticket category for that option. Use `null` to disable the category.
- `roleOptions`: optional overrides for reaction-role options, keyed by option ID.
- `roleOptions[optionId].roles`: roles to add/remove in this guild.
- `roleOptions[optionId].removeRolesOnAdd`: roles to remove when a configured role is added.
- `closedCategory`: optional closed-ticket category for this guild.
- `backupCategory`: optional overflow category for this guild.
- `claimedCategories`: optional per-staff claimed-ticket categories.
- `logs.channelId`: optional log channel in this guild. External guild logs are never sent to the primary BRAF log channel.
- `transcripts.channelId`: optional transcript notification channel in this guild. External guild transcripts are never sent to the primary BRAF transcript channel.

Do not copy role or category IDs from another server. Discord role and channel IDs belong to one guild.

The bot must be restarted after editing `guilds.json`. If a guild has no entry, its staff roles default to empty and its ticket category is disabled; the primary BRAF server retains the legacy configuration.

Ticket option/question/panel templates remain shared from the existing `options.jsonc`, `questions.jsonc`, and `panels.jsonc` files. The blacklist and aggregate bot statistics remain bot-wide. Ticket ownership, ticket permissions, logs, transcript history, and ticket retention are guild-scoped.

BRAF-only reminders, ownership escalation, feedback forms, and archive logging remain restricted to the configured primary BRAF guild.
