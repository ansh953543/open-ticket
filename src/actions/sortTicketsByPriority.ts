///////////////////////////////////////
//TICKET PRIORITY SORTING
///////////////////////////////////////
import { opendiscord, api } from "../index.js"
import * as discord from "discord.js"

/**Place ticket channels above regular category channels, highest priority first and oldest first within the same priority. */
export async function sortTicketsByPriority(channel:discord.TextChannel) {
    const category = channel.parent
    if (!category) return

    const siblings = [...category.children.cache.values()]
        .sort((a, b) => a.rawPosition - b.rawPosition || a.id.localeCompare(b.id))

    const others = siblings.filter((c) => !opendiscord.tickets.get(c.id))
    const tickets = siblings
        .map((c) => ({channel:c, ticket:opendiscord.tickets.get(c.id)}))
        .filter((entry): entry is {channel:typeof entry.channel, ticket:api.ODTicket} => !!entry.ticket)
        .sort((a, b) =>
            b.ticket.get("opendiscord:priority").value - a.ticket.get("opendiscord:priority").value ||
            (a.ticket.get("opendiscord:opened-on").value ?? 0) - (b.ticket.get("opendiscord:opened-on").value ?? 0)
        )

    if (siblings.length === 0) return
    const start = Math.min(...siblings.map((c) => c.rawPosition))
    const ordered = [...tickets.map((entry) => entry.channel), ...others]
    await channel.guild.channels.setPositions(ordered.map((c, index) => ({channel:c.id, position:start + index})))
}
