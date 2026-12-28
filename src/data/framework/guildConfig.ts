import fs from "node:fs"
import path from "node:path"
import { opendiscord, api } from "../../index.js"
import * as discord from "discord.js"

export type GuildOptionOverrides = {
    admins?:string[]
    readonlyAdmins?:string[]
    categoryId?:string|null
}

export type GuildSettings = {
    globalAdmins?:string[]
    permissions?:Record<string,string>
    ticketOptions?:Record<string, GuildOptionOverrides>
    roleOptions?:Record<string, {roles?:string[], removeRolesOnAdd?:string[]}>
    logs?:{channelId?:string}
    transcripts?:{channelId?:string}
    ticketSystem?:{
        closedCategory?:{enabled?:boolean, categoryId?:string|null}
        backupCategory?:{enabled?:boolean, categoryId?:string|null}
        claimedCategories?:{user:string, category:string}[]
    }
}

type GuildConfigFile = { guilds?:Record<string, GuildSettings> }
let cachedConfig:GuildConfigFile|null = null

function readGuildConfig():GuildConfigFile {
    if (cachedConfig) return cachedConfig
    const file = path.join(process.cwd(), "config", "guilds.json")
    try {
        cachedConfig = JSON.parse(fs.readFileSync(file, "utf8")) as GuildConfigFile
    } catch {
        cachedConfig = {guilds:{}}
    }
    return cachedConfig
}

export function getGuildSettings(guildId:string):GuildSettings {
    return readGuildConfig().guilds?.[guildId] ?? {}
}

export function isPrimaryGuild(guildId:string):boolean {
    return opendiscord.client.mainServer?.id === guildId
}

export function getGuildGlobalAdminIds(guildId:string, legacyDefaults:string[] = []):string[] {
    const settings = getGuildSettings(guildId)
    return settings.globalAdmins ?? (isPrimaryGuild(guildId) ? legacyDefaults : [])
}

export function getGuildOptionSettings(guildId:string, option:api.ODTicketOption):{admins:string[], readonlyAdmins:string[], categoryId:string|null} {
    const settings = getGuildSettings(guildId).ticketOptions?.[option.id.value]
    if (isPrimaryGuild(guildId)) {
        return {
            admins:settings?.admins ?? option.get("opendiscord:admins").value,
            readonlyAdmins:settings?.readonlyAdmins ?? option.get("opendiscord:admins-readonly").value,
            categoryId:settings && Object.prototype.hasOwnProperty.call(settings, "categoryId") ? (settings.categoryId ?? null) : (option.get("opendiscord:channel-category").value ?? null)
        }
    }
    return {
        admins:settings?.admins ?? [],
        readonlyAdmins:settings?.readonlyAdmins ?? [],
        categoryId:settings?.categoryId ?? null
    }
}

export function getGuildCategorySettings(guildId:string, generalConfig:any) {
    const configured = getGuildSettings(guildId).ticketSystem ?? {}
    const primary = isPrimaryGuild(guildId)
    return {
        closedCategory:primary ? (configured.closedCategory ?? generalConfig.data.ticketSystem.closedCategory) : (configured.closedCategory ?? {enabled:false, categoryId:""}),
        backupCategory:primary ? (configured.backupCategory ?? generalConfig.data.ticketSystem.backupCategory) : (configured.backupCategory ?? {enabled:false, categoryId:""}),
        claimedCategories:primary ? (configured.claimedCategories ?? generalConfig.data.ticketSystem.claimedCategories) : (configured.claimedCategories ?? [])
    }
}

/** Send a log/transcript post without ever routing an external guild's content into BRAF's channels. */
export async function sendGuildPost(guild:discord.Guild, postId:"opendiscord:logs"|"opendiscord:transcripts", payload:any):Promise<any|null> {
    if (isPrimaryGuild(guild.id)) {
        const post = opendiscord.posts.get(postId)
        return post ? await post.send(payload) : null
    }
    const settings = getGuildSettings(guild.id)
    const channelId = postId === "opendiscord:logs" ? settings.logs?.channelId : settings.transcripts?.channelId
    if (!channelId) return null
    try {
        const channel = await opendiscord.client.fetchGuildTextChannel(guild, channelId)
        if (!channel) return null
        const sendPayload = payload && typeof payload === "object" && "message" in payload ? payload.message : payload
        return await channel.send(sendPayload)
    } catch {
        opendiscord.log("Unable to send a guild-specific log or transcript post.", "warning", [{key:"guildid", value:guild.id, hidden:true}, {key:"channelid", value:channelId, hidden:true}])
        return null
    }
}

export function getGuildRoleSettings(guildId:string, option:api.ODRoleOption):{roles:string[], removeRolesOnAdd:string[]} {
    const configured = getGuildSettings(guildId).roleOptions?.[option.id.value]
    if (isPrimaryGuild(guildId)) {
        return {
            roles:configured?.roles ?? option.get("opendiscord:roles").value,
            removeRolesOnAdd:configured?.removeRolesOnAdd ?? option.get("opendiscord:remove-roles-on-add").value
        }
    }
    return {roles:configured?.roles ?? [], removeRolesOnAdd:configured?.removeRolesOnAdd ?? []}
}

export function getGuildPermission(guildId:string, permissionKey:string, fallback:string):string {
    return getGuildSettings(guildId).permissions?.[permissionKey] ?? fallback
}
