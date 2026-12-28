export type GuildOptionOverrides = {
    admins?:string[]
    readonlyAdmins?:string[]
    categoryId?:string|null
}

export type GuildRoleOverrides = { roles?:string[], removeRolesOnAdd?:string[] }

export type GuildSettings = {
    globalAdmins?:string[]
    permissions?:Record<string,string>
    ticketOptions?:Record<string, GuildOptionOverrides>
    roleOptions?:Record<string, GuildRoleOverrides>
    logs?:{channelId?:string}
    transcripts?:{channelId?:string}
    ticketSystem?:{
        closedCategory?:{enabled?:boolean, categoryId?:string|null}
        backupCategory?:{enabled?:boolean, categoryId?:string|null}
        claimedCategories?:{user:string, category:string}[]
    }
}

export function resolveGuildGlobalAdminIds(guildId:string, primaryGuildId:string|null, settings:GuildSettings, legacyDefaults:string[] = []):string[] {
    return settings.globalAdmins ?? (guildId === primaryGuildId ? legacyDefaults : [])
}

export function resolveGuildOptionSettings(
    guildId:string,
    primaryGuildId:string|null,
    settings:GuildOptionOverrides|undefined,
    defaults:{admins:string[], readonlyAdmins:string[], categoryId:string|null}
):{admins:string[], readonlyAdmins:string[], categoryId:string|null} {
    if (guildId === primaryGuildId) {
        return {
            admins:settings?.admins ?? defaults.admins,
            readonlyAdmins:settings?.readonlyAdmins ?? defaults.readonlyAdmins,
            categoryId:settings && Object.prototype.hasOwnProperty.call(settings, "categoryId") ? (settings.categoryId ?? null) : defaults.categoryId
        }
    }
    return {
        admins:settings?.admins ?? [],
        readonlyAdmins:settings?.readonlyAdmins ?? [],
        categoryId:settings?.categoryId ?? null
    }
}

export function resolveGuildCategorySettings(
    guildId:string,
    primaryGuildId:string|null,
    configured:GuildSettings["ticketSystem"],
    defaults:{closedCategory:{enabled:boolean, categoryId:string}, backupCategory:{enabled:boolean, categoryId:string}, claimedCategories:{user:string, category:string}[]}
) {
    const primary = guildId === primaryGuildId
    return {
        closedCategory:primary ? (configured?.closedCategory ?? defaults.closedCategory) : (configured?.closedCategory ?? {enabled:false, categoryId:""}),
        backupCategory:primary ? (configured?.backupCategory ?? defaults.backupCategory) : (configured?.backupCategory ?? {enabled:false, categoryId:""}),
        claimedCategories:primary ? (configured?.claimedCategories ?? defaults.claimedCategories) : (configured?.claimedCategories ?? [])
    }
}

export function resolveGuildRoleSettings(
    guildId:string,
    primaryGuildId:string|null,
    configured:GuildRoleOverrides|undefined,
    defaults:{roles:string[], removeRolesOnAdd:string[]}
):{roles:string[], removeRolesOnAdd:string[]} {
    if (guildId === primaryGuildId) {
        return {
            roles:configured?.roles ?? defaults.roles,
            removeRolesOnAdd:configured?.removeRolesOnAdd ?? defaults.removeRolesOnAdd
        }
    }
    return {roles:configured?.roles ?? [], removeRolesOnAdd:configured?.removeRolesOnAdd ?? []}
}

export function resolveGuildPermission(guildId:string, primaryGuildId:string|null, settings:GuildSettings, permissionKey:string, fallback:string):string {
    const override = settings.permissions?.[permissionKey]
    if (override) return override
    if (guildId === primaryGuildId) return fallback
    return ["none", "everyone", "admin"].includes(fallback) ? fallback : "admin"
}
