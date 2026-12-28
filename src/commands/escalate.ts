///////////////////////////////////////
//BRAF TICKET ESCALATION
///////////////////////////////////////
import { opendiscord, api, openticketUtils } from "../index.js"
import * as discord from "discord.js"

const OWNERSHIP_ROLE_ID = "1531912410946863134"
const MODERATION_ROLE_ID = "1531920208921366608"

async function canEscalate(guild:discord.Guild, user:discord.User) {
    const member = await guild.members.fetch(user.id).catch(() => null)
    return !!member && (member.roles.cache.has(OWNERSHIP_ROLE_ID) || member.roles.cache.has(MODERATION_ROLE_ID))
}

export async function registerActions() {
    if (opendiscord.actions.get("braf:escalate-ticket")) return
    const escalationAction = new api.ODAction("braf:escalate-ticket")
    opendiscord.actions.add(escalationAction)
    escalationAction.workers.add(new api.ODWorker("braf:escalate-ticket", 0, async (instance, params, origin, cancel) => {
        const {guild, channel, user, ticket, reason} = params as {guild:discord.Guild, channel:discord.TextChannel, user:discord.User, ticket:api.ODTicket, reason:string}
        if (!guild || channel.isThread() || !(channel instanceof discord.TextChannel)) throw new api.ODSystemError("Unable to escalate this ticket!")
        if (ticket.get("opendiscord:closed").value) throw new api.ODSystemError("Closed tickets cannot be escalated.")
        if (ticket.exists("braf:escalation") && ticket.get("braf:escalation").value) throw new api.ODSystemError("This ticket has already been escalated.")

        const ownershipRole = await guild.roles.fetch(OWNERSHIP_ROLE_ID)
        if (!ownershipRole) throw new api.ODSystemError("The configured Ownership role could not be found.")
        const creatorId = ticket.get("opendiscord:opened-by").value
        if (!creatorId) throw new api.ODSystemError("The ticket creator could not be identified.")

        const entry = {
            destinationType:"role",
            destinationId:OWNERSHIP_ROLE_ID,
            reason:reason.trim(),
            escalatedBy:user.id,
            escalatedAt:Date.now()
        }

        //Replace ticket staff access with Ownership; keep the ticket creator and bot/global administrators.
        const permissions:discord.OverwriteResolvable[] = [{
            type:discord.OverwriteType.Role,
            id:guild.roles.everyone.id,
            allow:[],
            deny:["ViewChannel", "SendMessages", "ReadMessageHistory"]
        }]
        const globalAdmins = opendiscord.configs.get("opendiscord:general").data.globalAdmins
        for (const adminId of globalAdmins) {
            if (adminId === OWNERSHIP_ROLE_ID) continue
            permissions.push({
                type:discord.OverwriteType.Role,
                id:adminId,
                allow:["ViewChannel", "SendMessages", "AddReactions", "AttachFiles", "SendPolls", "ReadMessageHistory", "ManageMessages", "PinMessages", "EmbedLinks"],
                deny:[]
            })
        }
        permissions.push({
            type:discord.OverwriteType.Role,
            id:OWNERSHIP_ROLE_ID,
            allow:["ViewChannel", "SendMessages", "AddReactions", "AttachFiles", "SendPolls", "ReadMessageHistory", "ManageMessages", "PinMessages", "EmbedLinks"],
            deny:[]
        })
        permissions.push({
            type:discord.OverwriteType.Member,
            id:creatorId,
            allow:["ViewChannel", "SendMessages", "AddReactions", "AttachFiles", "SendPolls", "ReadMessageHistory", "EmbedLinks", "PinMessages"],
            deny:[]
        })
        if (guild.members.me) permissions.push({
            type:discord.OverwriteType.Member,
            id:guild.members.me.id,
            allow:["ViewChannel", "SendMessages", "AddReactions", "AttachFiles", "SendPolls", "ReadMessageHistory", "ManageMessages", "PinMessages", "EmbedLinks"],
            deny:[]
        })

        ticket.get("opendiscord:busy").value = true
        try {
            await channel.permissionOverwrites.set(permissions)
            // Do not mutate ticket.option: option objects are shared by every ticket of this type.
            // The escalated channel's actual overwrites above are the source of truth.
            ticket.get("opendiscord:participants").value = [{type:"user", id:creatorId}]
            ticket.get("opendiscord:participants").refreshDatabase()

            if (ticket.exists("braf:escalation")) ticket.get("braf:escalation").value = entry
            else ticket.add(new api.ODTicketData("braf:escalation", entry))

            if (ticket.exists("braf:escalation-history")) {
                const history = ticket.get("braf:escalation-history").value
                ticket.get("braf:escalation-history").value = [...history, entry]
            } else {
                ticket.add(new api.ODTicketData("braf:escalation-history", [entry]))
            }

            // Refresh the framework permission manager so removed staff lose support access immediately.
            const permissionLoader = await import("../data/framework/permissionLoader.js")
            await permissionLoader.removeTicketPermissions(ticket)
            await permissionLoader.addTicketPermissions(ticket)

            const auditText = "📤 **Ticket escalated to Ownership**\nEscalated by: " + discord.userMention(user.id) + "\nReason: " + entry.reason
            await channel.send({content:discord.roleMention(OWNERSHIP_ROLE_ID) + "\n" + auditText, allowedMentions:{roles:[OWNERSHIP_ROLE_ID], users:[user.id]}})
            opendiscord.log("A BRAF ticket was escalated to Ownership.", "info", [
                {key:"channelid", value:channel.id, hidden:true},
                {key:"escalatedby", value:user.id, hidden:true},
                {key:"destination", value:OWNERSHIP_ROLE_ID, hidden:true},
                {key:"reason", value:entry.reason}
            ])
            openticketUtils.updateTicketMessage(guild, channel, user, ticket)
        } finally {
            ticket.get("opendiscord:busy").value = false
        }
    }))
}

export async function registerButtonResponders() {
    if (opendiscord.responders.buttons.get("braf:escalate-ticket")) return
    opendiscord.responders.buttons.add(new api.ODButtonResponder("braf:escalate-ticket", /^braf:escalate-ticket$/))
    opendiscord.responders.buttons.get("braf:escalate-ticket")!.workers.add(new api.ODWorker("braf:escalate-ticket", 0, async (instance, params, origin, cancel) => {
        const {guild, channel, user, message} = instance
        if (!guild || channel.isDMBased() || !(await canEscalate(guild, user))) return cancel()
        const ticket = opendiscord.tickets.get(channel.id)
        if (!ticket || ticket.get("opendiscord:ticket-message").value !== message.id) return cancel()
        if (ticket.get("opendiscord:closed").value || (ticket.exists("braf:escalation") && ticket.get("braf:escalation").value)) return cancel()
        instance.modal(await opendiscord.components.modals.get("braf:escalate-ticket-reason")!.build(origin, {guild, channel, user, ticket, message}))
    }))
}

export async function registerModalResponders() {
    if (opendiscord.responders.modals.get("braf:escalate-ticket-reason")) return
    opendiscord.responders.modals.add(new api.ODModalResponder("braf:escalate-ticket-reason", /^braf:escalate-ticket-reason\|([^|]+)\|([^|]+)/))
    opendiscord.responders.modals.get("braf:escalate-ticket-reason")!.workers.add(new api.ODWorker("braf:escalate-ticket-reason", 0, async (instance, params, origin, cancel) => {
        const {guild, user} = instance
        const match = /^braf:escalate-ticket-reason\|([^|]+)\|([^|]+)/.exec(instance.interaction.customId)
        if (!match || !guild || !(await canEscalate(guild, user))) return cancel()
        const channel = await opendiscord.client.fetchTextChannel(match[1])
        if (!channel || channel.isDMBased()) return cancel()
        const ticket = opendiscord.tickets.get(channel.id)
        if (!ticket || ticket.get("opendiscord:ticket-message").value !== match[2]) return cancel()
        if (ticket.get("opendiscord:closed").value || (ticket.exists("braf:escalation") && ticket.get("braf:escalation").value)) return cancel()

        const reason = instance.values.getTextField("reason", true).trim()
        if (!reason) return cancel()
        await instance.defer("update", false)
        await opendiscord.actions.get("braf:escalate-ticket")!.run(origin, {guild, channel, user, ticket, reason})
        await instance.update(await opendiscord.builders.messages.getSafe("opendiscord:ticket-message").build("other", {guild, channel, user, ticket}))
    }))
}
