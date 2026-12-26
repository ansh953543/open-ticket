///////////////////////////////////////
// BRAF TICKET SUPPORT FEATURES
///////////////////////////////////////
import { opendiscord, api } from "../../index.js"
import * as discord from "discord.js"

const globalDatabase = opendiscord.databases.get("opendiscord:global")
const OWNERSHIP_ROLE_ID = "1531912410946863134"
const METRICS_CATEGORY = "braf:ticket-metrics"
const ACTIVITY_CATEGORY = "braf:ticket-activity"
const INACTIVITY_ALERT_MS = 8 * 60 * 60 * 1000
const OWNER_ESCALATION_MS = 5 * 60 * 60 * 1000
const MONITOR_INTERVAL_MS = 60 * 1000
const bootId = Date.now()

type FeedbackRatings = {
    staff?: number
    experience?: number
    system?: number
}

type TicketMetrics = {
    creatorId: string
    openedAt: number
    lastUserMessageAt: number
    lastStaffResponseAt: number
    firstStaffResponseAt: number | null
    firstResponseMs: number | null
    responseCount: number
    responseTotalMs: number
    staffResponderId: string | null
    alertSent: boolean
    ownerDmSent: boolean
    ownerDmMissingLogged?: boolean
    feedbackSent: boolean
    feedbackRatings?: FeedbackRatings
    feedbackSubmittedAt?: number | null
    bootId?: number
}

async function getMetrics(ticketId:string):Promise<TicketMetrics|null> {
    const rows = await globalDatabase.getCategory(METRICS_CATEGORY) ?? []
    return (rows.find((row:any) => row.key === ticketId)?.value as TicketMetrics | undefined) ?? null
}

async function saveMetrics(ticketId:string, metrics:TicketMetrics) {
    await globalDatabase.set(METRICS_CATEGORY, ticketId, metrics)
}

async function sendActivityLogEntry(ticketId:string, type:string, actorId:string, timestamp:number, details?:Record<string,unknown>) {
    const logChannelId = opendiscord.env.getVariable("BRAF_TICKET_ACTIVITY_CHANNEL_ID") ?? ""
    const guild = opendiscord.client.mainServer
    if (!logChannelId || !guild) return
    const channel = await opendiscord.client.fetchTextChannel(logChannelId).catch(() => null)
    if (!channel || channel.isDMBased() || channel.guild.id !== guild.id) {
        opendiscord.log("BRAF ticket activity log destination must be a text channel in the configured BRAF server.", "warning")
        return
    }
    const detailFields = Object.entries(details ?? {})
        .filter(([key]) => key !== "messageId")
        .slice(0, 5)
        .map(([key, value]) => ({name:key, value:String(value).slice(0, 900), inline:true}))
    const embed = new discord.EmbedBuilder()
        .setColor(0xf8ab00)
        .setTitle("BRAF Ticket Activity")
        .setDescription("**Ticket:** <#" + ticketId + ">\n**Action:** " + type.replace(/_/g, " ") + "\n**Actor:** <@" + actorId + ">")
        .setTimestamp(new Date(timestamp))
    if (detailFields.length) embed.addFields(detailFields)
    await channel.send({embeds:[embed], allowedMentions:{parse:[]}}).catch(() => {
        opendiscord.log("Unable to post a BRAF ticket activity entry.", "warning", [{key:"channelid", value:logChannelId, hidden:true}])
    })
}

async function recordActivity(ticketId:string, type:string, actorId:string, timestamp:number, details?:Record<string,unknown>) {
    const rows = await globalDatabase.getCategory(ACTIVITY_CATEGORY) ?? []
    const current = rows.find((row:any) => row.key === ticketId)?.value ?? []
    const events = Array.isArray(current) ? current : []
    if (details?.messageId && events.some((event:any) => event.messageId === details.messageId)) return
    events.push({type, actorId, timestamp, ...(details ?? {})})
    await globalDatabase.set(ACTIVITY_CATEGORY, ticketId, events.slice(-250))
    await sendActivityLogEntry(ticketId, type, actorId, timestamp, details)
}

function createInitialMetrics(creatorId:string, openedAt:number):TicketMetrics {
    return {
        creatorId,
        openedAt,
        lastUserMessageAt:openedAt,
        lastStaffResponseAt:0,
        firstStaffResponseAt:null,
        firstResponseMs:null,
        responseCount:0,
        responseTotalMs:0,
        staffResponderId:null,
        alertSent:false,
        ownerDmSent:false,
        feedbackSent:false,
        feedbackRatings:{},
        feedbackSubmittedAt:null,
        bootId:0
    }
}

async function isStaffMessage(message:discord.Message, ticket:api.ODTicket):Promise<boolean> {
    if (!message.guild || message.author.bot) return false
    const globalAdmins:string[] = opendiscord.configs.get("opendiscord:general").data.globalAdmins ?? []
    let adminIds:string[] = []
    try {
        adminIds = [...ticket.option.get("opendiscord:admins").value]
    } catch {}
    if (ticket.exists("braf:escalation") && ticket.get("braf:escalation").value) adminIds = [OWNERSHIP_ROLE_ID]
    if (globalAdmins.includes(message.author.id) || adminIds.includes(message.author.id)) return true
    const member = message.member ?? await message.guild.members.fetch(message.author.id).catch(() => null)
    if (!member) return false
    return [...globalAdmins, ...adminIds].some((id) => member.roles.cache.has(id))
}

async function applyMessageToMetrics(message:discord.Message, ticket:api.ODTicket, metrics:TicketMetrics) {
    if (message.author.bot || message.channel.isDMBased()) return
    const creatorId = ticket.get("opendiscord:opened-by").value
    if (!creatorId) return
    const timestamp = message.createdTimestamp

    if (message.author.id === creatorId) {
        if (timestamp >= metrics.lastUserMessageAt) {
            metrics.lastUserMessageAt = timestamp
            metrics.alertSent = false
            metrics.ownerDmSent = false
            await recordActivity(ticket.id.value, "user_message", message.author.id, timestamp, {messageId:message.id})
        }
        return
    }

    if (await isStaffMessage(message, ticket) && metrics.lastStaffResponseAt < metrics.lastUserMessageAt && timestamp > metrics.lastUserMessageAt) {
        const responseTime = Math.max(0, timestamp - metrics.lastUserMessageAt)
        if (metrics.firstStaffResponseAt === null) {
            metrics.firstStaffResponseAt = timestamp
            metrics.firstResponseMs = responseTime
        }
        metrics.lastStaffResponseAt = timestamp
        metrics.responseCount += 1
        metrics.responseTotalMs += responseTime
        if (!metrics.staffResponderId) metrics.staffResponderId = message.author.id
        metrics.alertSent = false
        metrics.ownerDmSent = false
        await recordActivity(ticket.id.value, "staff_response", message.author.id, timestamp, {responseTimeMs:responseTime, messageId:message.id})
    }
}

function buildFeedbackComponents(ticketId:string, ratings:FeedbackRatings) {
    const definitions = [
        {key:"staff", label:"Staff Performance"},
        {key:"experience", label:"Support Experience"},
        {key:"system", label:"Overall System"}
    ] as const
    return definitions.map((definition) => {
        const menu = new discord.StringSelectMenuBuilder()
            .setCustomId("braf-feedback|" + ticketId + "|" + definition.key)
            .setPlaceholder(ratings[definition.key] ? definition.label + " rated: " + ratings[definition.key] + "/5" : "Rate " + definition.label)
            .setMinValues(1)
            .setMaxValues(1)
            .setDisabled(typeof ratings[definition.key] === "number")
            .addOptions(
                {label:"1 - Poor", value:"1"},
                {label:"2 - Fair", value:"2"},
                {label:"3 - Good", value:"3"},
                {label:"4 - Very Good", value:"4"},
                {label:"5 - Excellent", value:"5"}
            )
        return new discord.ActionRowBuilder<discord.StringSelectMenuBuilder>().addComponents(menu).toJSON()
    })
}

export async function sendTicketFeedbackRequest(ticket:api.ODTicket) {
    const creatorId = ticket.get("opendiscord:opened-by").value
    if (!creatorId) return
    const openedAt = ticket.get("opendiscord:opened-on").value ?? Date.now()
    const metrics = (await getMetrics(ticket.id.value)) ?? createInitialMetrics(creatorId, openedAt)
    if (metrics.feedbackSent) return

    try {
        const creator = await opendiscord.client.client.users.fetch(creatorId)
        const message = "**BRAF Support – Feedback Request**\n\nYour ticket has been successfully closed.\n\nWe would appreciate your feedback to help us maintain and improve our support standards.\n\nPlease take a moment to rate:\n\n1. **Staff Performance:** How would you rate the staff member who handled your ticket?\n2. **Support Experience:** How was your overall experience with our support team?\n3. **Overall System:** How would you rate the BRAF ticket support system?\n\nYour feedback is entirely optional and will be used to improve our services.\n\nThank you for your time and cooperation.\n\n**British Royal Armed Forces | Support Department**"
        await creator.send({
            content:message,
            components:buildFeedbackComponents(ticket.id.value, metrics.feedbackRatings ?? {})
        })
        metrics.feedbackSent = true
        await saveMetrics(ticket.id.value, metrics)
        await recordActivity(ticket.id.value, "ticket_closed", opendiscord.client.client.user?.id ?? "bot", ticket.get("opendiscord:closed-on").value ?? Date.now())
        await recordActivity(ticket.id.value, "feedback_requested", opendiscord.client.client.user?.id ?? "bot", Date.now())
    } catch (error) {
        opendiscord.log("Unable to send BRAF ticket feedback DM.", "warning", [
            {key:"ticketid", value:ticket.id.value, hidden:true},
            {key:"creatorid", value:creatorId, hidden:true}
        ])
        metrics.feedbackSent = true
        await saveMetrics(ticket.id.value, metrics)
    }
}

async function handleFeedbackInteraction(interaction:discord.StringSelectMenuInteraction) {
    const parts = interaction.customId.split("|")
    if (parts.length !== 3 || parts[0] !== "braf-feedback") return
    const ticketId = parts[1]
    const category = parts[2] as keyof FeedbackRatings
    if (!["staff", "experience", "system"].includes(category)) return

    const metrics = await getMetrics(ticketId)
    if (!metrics || interaction.user.id !== metrics.creatorId) {
        await interaction.reply({content:"This feedback form is not assigned to your account.", ephemeral:true})
        return
    }
    const rating = Number(interaction.values[0])
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return
    metrics.feedbackRatings = metrics.feedbackRatings ?? {}
    metrics.feedbackRatings[category] = rating
    const complete = ["staff", "experience", "system"].every((key) => typeof metrics.feedbackRatings?.[key as keyof FeedbackRatings] === "number")
    if (complete) metrics.feedbackSubmittedAt = Date.now()
    await saveMetrics(ticketId, metrics)
    await recordActivity(ticketId, "feedback_rating_submitted", interaction.user.id, Date.now(), {category, rating})
    await interaction.update({
        content:complete
            ? "**BRAF Support – Feedback Received**\n\nThank you for taking the time to share your feedback. Your responses have been recorded and will help us improve our support standards."
            : "**BRAF Support – Feedback Request**\n\nThank you. Your rating has been recorded. You may complete the remaining sections below whenever convenient.",
        components:buildFeedbackComponents(ticketId, metrics.feedbackRatings)
    })
}

function getStaffRoleIds(ticket:api.ODTicket, guild:discord.Guild):string[] {
    let ids:string[] = []
    try {
        ids = [...ticket.option.get("opendiscord:admins").value]
    } catch {}
    if (ticket.exists("braf:escalation") && ticket.get("braf:escalation").value) ids = [OWNERSHIP_ROLE_ID]
    return [...new Set(ids.filter((id) => guild.roles.cache.has(id)))]
}

async function syncRecentMessages(channel:discord.TextChannel, ticket:api.ODTicket, metrics:TicketMetrics) {
    if (metrics.bootId === bootId) return
    const messages = await channel.messages.fetch({limit:50}).catch(() => null)
    if (messages) {
        const ordered = [...messages.values()].sort((a,b) => a.createdTimestamp - b.createdTimestamp)
        for (const message of ordered) await applyMessageToMetrics(message, ticket, metrics)
    }
    metrics.bootId = bootId
}

async function monitorTickets() {
    const guild = opendiscord.client.mainServer
    if (!guild) return

    for (const ticket of opendiscord.tickets.getAll()) {
        const channel = await opendiscord.tickets.getTicketChannel(ticket).catch(() => null)
        if (!channel || channel.isThread() || !(channel instanceof discord.TextChannel)) continue
        const creatorId = ticket.get("opendiscord:opened-by").value
        if (!creatorId) continue
        const openedAt = ticket.get("opendiscord:opened-on").value ?? Date.now()
        const storedMetrics = await getMetrics(ticket.id.value)
        const metrics = storedMetrics ?? createInitialMetrics(creatorId, openedAt)
        if (!storedMetrics) await recordActivity(ticket.id.value, "ticket_opened", creatorId, openedAt)

        if (metrics.bootId !== bootId) await syncRecentMessages(channel, ticket, metrics)

        if (ticket.get("opendiscord:closed").value) {
            await saveMetrics(ticket.id.value, metrics)
            continue
        }

        const unanswered = metrics.lastStaffResponseAt < metrics.lastUserMessageAt
        if (!unanswered) {
            await saveMetrics(ticket.id.value, metrics)
            continue
        }

        const elapsed = Date.now() - metrics.lastUserMessageAt
        if (!metrics.alertSent && elapsed >= INACTIVITY_ALERT_MS) {
            const roleIds = getStaffRoleIds(ticket, guild)
            const mentions = roleIds.map((id) => "<@&" + id + ">").join(" ")
            await channel.send({
                content:(mentions ? mentions + "\n" : "") + "⏰ **BRAF Ticket Reminder**\nThis ticket has been awaiting a staff response for 8 hours. Please review and respond.",
                allowedMentions:{roles:roleIds}
            }).catch(() => null)
            metrics.alertSent = true
            await recordActivity(ticket.id.value, "eight_hour_staff_alert", opendiscord.client.client.user?.id ?? "bot", Date.now())
        }

        if (metrics.alertSent && !metrics.ownerDmSent && elapsed >= INACTIVITY_ALERT_MS + OWNER_ESCALATION_MS) {
            const ownerId = opendiscord.env.getVariable("BRAF_OWNER_USER_ID") ?? ""
            if (ownerId) {
                const owner = await opendiscord.client.client.users.fetch(ownerId).catch(() => null)
                if (owner) {
                    await owner.send("⚠️ **BRAF Ticket Escalation**\n\nA ticket has remained unanswered for 13 hours, including the 8-hour staff reminder and the additional 5-hour waiting period.\n\n**Ticket:** " + channel.toString() + "\n**Creator:** <@" + creatorId + ">\n**Ticket type:** " + ticket.option.id.value).catch(() => null)
                    metrics.ownerDmSent = true
                    await recordActivity(ticket.id.value, "owner_escalation_dm", ownerId, Date.now())
                }
            } else if (!metrics.ownerDmMissingLogged) {
                opendiscord.log("BRAF_OWNER_USER_ID is not configured; owner inactivity DM is waiting for the owner's Discord user ID.", "warning")
                metrics.ownerDmMissingLogged = true
            }
        }

        await saveMetrics(ticket.id.value, metrics)
    }
}

export function registerBrafTicketFeaturesTasks() {
    opendiscord.tasks.add(new api.ODTask("braf:ticket-support-features", 0, () => {
        opendiscord.client.client.on("messageCreate", async (message) => {
            if (!message.guild || message.guild.id !== opendiscord.client.mainServer?.id || message.author.bot || message.channel.isDMBased()) return
            const ticket = opendiscord.tickets.get(message.channelId)
            if (!ticket || ticket.get("opendiscord:closed").value) return
            const creatorId = ticket.get("opendiscord:opened-by").value
            if (!creatorId) return
            const openedAt = ticket.get("opendiscord:opened-on").value ?? Date.now()
            const metrics = (await getMetrics(ticket.id.value)) ?? createInitialMetrics(creatorId, openedAt)
            await applyMessageToMetrics(message, ticket, metrics)
            await saveMetrics(ticket.id.value, metrics)
        })

        opendiscord.client.client.on("interactionCreate", async (interaction) => {
            if (interaction.isStringSelectMenu() && interaction.customId.startsWith("braf-feedback|")) {
                await handleFeedbackInteraction(interaction).catch(() => {
                    if (!interaction.replied && !interaction.deferred) interaction.reply({content:"Unable to save your feedback right now. Please try again later.", ephemeral:true}).catch(() => null)
                })
            }
        })

        void monitorTickets()
        setInterval(() => { void monitorTickets() }, MONITOR_INTERVAL_MS)
    }))
}
