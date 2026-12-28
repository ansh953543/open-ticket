import { opendiscord, api, utilities } from "../../index.js"

export async function loadAllCooldowns() {
    for (const guild of opendiscord.client.client.guilds.cache.values()) {
        await opendiscord.options.loopAll((option) => {
            if (!(option instanceof api.ODTicketOption)) return
            loadTicketOptionCooldown(option, guild.id)
        })
    }
    // Also initialize cooldown namespaces for servers the bot joins after startup.
    opendiscord.client.client.on("guildCreate", async (guild) => {
        await opendiscord.options.loopAll((option) => {
            if (!(option instanceof api.ODTicketOption)) return
            loadTicketOptionCooldown(option, guild.id)
        })
    })
}

export const loadTicketOptionCooldown = (option:api.ODTicketOption, guildId?:string) => {
    if (option.get("opendiscord:cooldown-enabled").value){
        const id = "opendiscord:option-cooldown_" + (guildId ? guildId + "_" : "") + option.id.value
        if (opendiscord.cooldowns.exists(id)) return
        const minutes = option.get("opendiscord:cooldown-minutes").value
        const milliseconds = minutes * 60000
        opendiscord.cooldowns.add(new api.ODTimeoutCooldown(id, milliseconds))
    }
}
