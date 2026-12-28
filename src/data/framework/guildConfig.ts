import fs from "node:fs"
import path from "node:path"
import { opendiscord, api } from "../../index.js"
import * as discord from "discord.js"
import {
    resolveGuildGlobalAdminIds,
    resolveGuildOptionSettings,
    resolveGuildCategorySettings,
    resolveGuildRoleSettings,
    resolveGuildPermission,
    type GuildSettings
} from "./guildConfigResolver.js"

export type { GuildOptionOverrides, GuildRoleOverrides, GuildSettings } from "./guildConfigResolver.js"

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
    return resolveGuildGlobalAdminIds(guildId, opendiscord.client.mainServer?.id ?? null, getGuildSettings(guildId), legacyDefaults)
}

export function getGuildOptionSettings(guildId:string, option:api.ODTicketOption):{admins:string[], readonlyAdmins:string[], categoryId:string|null} {
    return resolveGuildOptionSettings(
        guildId,
        opendiscord.client.mainServer?.id ?? null,
        getGuildSettings(guildId).ticketOptions?.[option.id.value],
        {
            admins:option.get("opendiscord:admins").value,
            readonlyAdmins:option.get("opendiscord:admins-readonly").value,
            categoryId:option.get("opendiscord:channel-category").value ?? null
        }
    )
}

export function getGuildCategorySettings(guildId:string, generalConfig:any) {
    return resolveGuildCategorySettings(
        guildId,
        opendiscord.client.mainServer?.id ?? null,
        getGuildSettings(guildId).ticketSystem,
        {
            closedCategory:generalConfig.data.ticketSystem.closedCategory,
            backupCategory:generalConfig.data.ticketSystem.backupCategory,
            claimedCategories:generalConfig.data.ticketSystem.claimedCategories
        }
    )
}

export function getGuildRoleSettings(guildId:string, option:any):{roles:string[], removeRolesOnAdd:string[]} {
    return resolveGuildRoleSettings(
        guildId,
        opendiscord.client.mainServer?.id ?? null,
        getGuildSettings(guildId).roleOptions?.[option.id.value],
        {
            roles:option.get("opendiscord:roles").value,
            removeRolesOnAdd:option.get("opendiscord:remove-roles-on-add").value
        }
    )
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

export function getGuildPermission(guildId:string, permissionKey:string, fallback:string):string {
    return resolveGuildPermission(guildId, opendiscord.client.mainServer?.id ?? null, getGuildSettings(guildId), permissionKey, fallback)
}
