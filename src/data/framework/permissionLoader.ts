import { opendiscord, api, utilities } from "../../index.js"
import * as discord from "discord.js"

export async function loadAllPermissions() {
    const generalConfig = opendiscord.configs.get("opendiscord:general")
    if (!generalConfig) return
    const mainServer = opendiscord.client.mainServer
    if (!mainServer) return

    //DEVELOPER & OWNER
    const developer = (await opendiscord.client.client.application.fetch()).owner
    if (developer instanceof discord.User){
        opendiscord.permissions.add(new api.ODPermission("opendiscord:developer-" + developer.id, "global-user", "developer", developer))
    }else if (developer instanceof discord.Team){
        developer.members.forEach((member) => {
            opendiscord.permissions.add(new api.ODPermission("opendiscord:developer-" + member.user.id, "global-user", "developer", member.user))
        })
    }
    const owner = (await mainServer.members.fetch(mainServer.ownerId)).user
    opendiscord.permissions.add(new api.ODPermission("opendiscord:owner-" + owner.id, "global-user", "owner", owner))

    //GLOBAL ADMINS
    for (const admin of generalConfig.data.globalAdmins){
        const role = await opendiscord.client.fetchGuildRole(mainServer, admin)
        if (!role) {
            opendiscord.log("Unable to register permission for global admin; skipping missing role.", "error", [
                {key:"roleid", value:admin}
            ])
            continue
        }

        opendiscord.permissions.add(new api.ODPermission("opendiscord:global-admin-" + admin, "global-role", "admin", role))
    }

    //TICKET ADMINS
    await opendiscord.tickets.loopAll(async (ticket) => {
        try {
            const guild = opendiscord.tickets.getGuild(ticket)
            if (!guild) return
            const channel = await opendiscord.client.fetchGuildTextChannel(guild, ticket.id.value)
            if (!channel) return

            const admins = ticket.option.exists("opendiscord:admins") ? ticket.option.get("opendiscord:admins").value : []
            const readAdmins = ticket.option.exists("opendiscord:admins-readonly") ? ticket.option.get("opendiscord:admins-readonly").value : []
            const escalated = ticket.exists("braf:escalation") && Boolean(ticket.get("braf:escalation").value)

            for (const admin of admins.concat(readAdmins)){
                if (escalated && admin !== "1531912410946863134") continue
                if (opendiscord.permissions.exists("opendiscord:ticket-admin_" + ticket.id.value + "_" + admin)) continue
                const role = await guild.roles.fetch(admin)
                if (!role) {
                    opendiscord.log("Unable to register permission for ticket admin; skipping missing role.", "error", [
                        {key:"roleid", value:admin},
                        {key:"ticketid", value:ticket.id.value, hidden:true}
                    ])
                    continue
                }

                opendiscord.permissions.add(new api.ODPermission("opendiscord:ticket-admin_" + ticket.id.value + "_" + admin, "channel-role", "support", role, channel))
            }
        }catch(err){
            process.emit("uncaughtException", err)
            opendiscord.log("Ticket Admin Loading Permissions Error (see above)", "error")
        }
    })
}

export const addTicketPermissions = async (ticket:api.ODTicket) => {
    const guild = opendiscord.tickets.getGuild(ticket)
    if (!guild) return
    const channel = await opendiscord.client.fetchGuildTextChannel(guild, ticket.id.value)
    if (!channel) return

    const escalated = ticket.exists("braf:escalation") && Boolean(ticket.get("braf:escalation").value)
    const admins = (ticket.option.exists("opendiscord:admins") ? ticket.option.get("opendiscord:admins").value : []).filter((admin) => !escalated || admin === "1531912410946863134")
    const readAdmins = (ticket.option.exists("opendiscord:admins-readonly") ? ticket.option.get("opendiscord:admins-readonly").value : []).filter((admin) => !escalated || admin === "1531912410946863134")

    for (const admin of admins.concat(readAdmins)){
        if (opendiscord.permissions.exists("opendiscord:ticket-admin_" + ticket.id.value + "_" + admin)) continue
        const role = await guild.roles.fetch(admin)
        if (!role) {
            opendiscord.log("Unable to register permission for ticket admin; skipping missing role.", "error", [
                {key:"roleid", value:admin},
                {key:"ticketid", value:ticket.id.value, hidden:true}
            ])
            continue
        }

        opendiscord.permissions.add(new api.ODPermission("opendiscord:ticket-admin_" + ticket.id.value + "_" + admin, "channel-role", "support", role, channel))
    }
}

export const removeTicketPermissions = async (ticket:api.ODTicket) => {
    const admins = ticket.option.exists("opendiscord:admins") ? ticket.option.get("opendiscord:admins").value : []
    const readAdmins = ticket.option.exists("opendiscord:admins-readonly") ? ticket.option.get("opendiscord:admins-readonly").value : []

    for (const admin of admins.concat(readAdmins)){
        if (!opendiscord.permissions.exists("opendiscord:ticket-admin_" + ticket.id.value + "_" + admin)) continue
        opendiscord.permissions.remove("opendiscord:ticket-admin_" + ticket.id.value + "_" + admin)
    }
}