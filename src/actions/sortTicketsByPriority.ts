///////////////////////////////////////
//TICKET PRIORITY SORTING
///////////////////////////////////////
import { opendiscord, api } from "../index.js"
import * as discord from "discord.js"

/**Reorder the ticket channels of a category: highest priority on top, oldest first within the same priority. Other channels stay above the tickets. */
export async function sortTicketsByPriority(channel:discord.TextChannel) {
    const category = channel.parent
    if (!category) return

    const siblings = [...category.children.cache.values()]
        .filter((c) => c.type === discord.ChannelType.GuildText || c.type === discord.ChannelType.GuildAnnouncement)
        .sort((a, b) => a.rawPosition - b.rawPosition || a.id.localeCompare(b.id))

    const others = siblings.filter((c) => !opendiscord.tickets.get(c.id))
    const tickets = siblings
        .map((c) => ({channel:c, ticket:opendiscord.tickets.get(c.id)}))
        .filter((entry): entry is {channel:typeof entry.channel, ticket:api.ODTicket} => !!entry.ticket)
        .sort((a, b) =>
            b.ticket.get("opendiscord:priority").value - a.ticket.get("opendiscord:priority").value ||
            (a.ticket.get("opendiscord:opened-on").value ?? 0) - (b.ticket.get("opendiscord:opened-on").value ?? 0)
        )

    const start = Math.min(...siblings.map((c) => c.rawPosition))
    const ordered = [...others, ...tickets.map((entry) => entry.channel)]
    await channel.guild.channels.setPositions(ordered.map((c, index) => ({channel:c.id, position:start + index})))
}
