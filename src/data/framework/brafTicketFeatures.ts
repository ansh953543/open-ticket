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
    feedbackNextAttemptAt?: number
    feedbackAttemptCount?: number
    alertNextAttemptAt?: number
    ownerDmNextAttemptAt?: number
    responseCycleCount?: number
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

async function sendActivityLogEntry(ticketId:string, type:string, actorId:string, timestamp:number, details?:Record<string,unknown>):Promise<boolean> {
    const logChannelId = opendiscord.env.getVariable("BRAF_TICKET_ACTIVITY_CHANNEL_ID") ?? ""
    const guild = opendiscord.client.mainServer
    if (!logChannelId || !guild) return false
    const channel = await opendiscord.client.fetchTextChannel(logChannelId).catch(() => null)
    if (!channel || channel.isDMBased() || channel.guild.id !== guild.id) {
        opendiscord.log("BRAF ticket activity log destination must be a text channel in the configured BRAF server.", "warning")
        return false
    }
    const detailFields = Object.entries(details ?? {})
        .filter(([key]) => !["messageId", "discordLogSent", "discordLogNextAttemptAt"].includes(key))
        .slice(0, 5)
        .map(([key, value]) => ({name:key, value:String(value).slice(0, 900), inline:true}))
    const embed = new discord.EmbedBuilder()
        .setColor(0xf8ab00)
        .setTitle("BRAF Ticket Activity")
        .setDescription("**Ticket:** <#" + ticketId + ">\n**Action:** " + type.replace(/_/g, " ") + "\n**Actor:** <@" + actorId + ">")
        .setTimestamp(new Date(timestamp))
    if (detailFields.length) embed.addFields(detailFields)
    return await channel.send({embeds:[embed], allowedMentions:{parse:[]}}).then(() => true).catch(() => {
        opendiscord.log("Unable to post a BRAF ticket activity entry; retry scheduled.", "warning", [{key:"channelid", value:logChannelId, hidden:true}])
        return false
    })
}

async function recordActivity(ticketId:string, type:string, actorId:string, timestamp:number, details?:Record<string,unknown>) {
    const rows = await globalDatabase.getCategory(ACTIVITY_CATEGORY) ?? []
    const current = rows.find((row:any) => row.key === ticketId)?.value ?? []
    const events = Array.isArray(current) ? current : []
    if (details?.messageId && events.some((event:any) => event.messageId === details.messageId)) return
    if (type === "ticket_closed" && events.some((event:any) => event.type === "ticket_closed")) return
    const event:any = {type, actorId, timestamp, discordLogSent:false, ...(details ?? {})}
    events.push(event)
    await globalDatabase.set(ACTIVITY_CATEGORY, ticketId, events.slice(-250))
    if (await sendActivityLogEntry(ticketId, type, actorId, timestamp, details)) {
        event.discordLogSent = true
        await globalDatabase.set(ACTIVITY_CATEGORY, ticketId, events.slice(-250))
    } else {
        event.discordLogNextAttemptAt = Date.now() + 15 * 60 * 1000
        await globalDatabase.set(ACTIVITY_CATEGORY, ticketId, events.slice(-250))
    }
}

async function flushPendingActivityLogs() {
    const rows = await globalDatabase.getCategory(ACTIVITY_CATEGORY) ?? []
    for (const row of rows as any[]) {
        const events = Array.isArray(row.value) ? row.value : []
        let changed = false
        for (const event of events) {
            if (event.discordLogSent !== false || (event.discordLogNextAttemptAt ?? 0) > Date.now()) continue
            const sent = await sendActivityLogEntry(row.key, event.type, event.actorId, event.timestamp, event)
            event.discordLogNextAttemptAt = Date.now() + 15 * 60 * 1000
            if (sent) {
                event.discordLogSent = true
                delete event.discordLogNextAttemptAt
            }
            changed = true
        }
        if (changed) await globalDatabase.set(ACTIVITY_CATEGORY, row.key, events.slice(-250))
    }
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
            metrics.alertNextAttemptAt = undefined
            metrics.ownerDmNextAttemptAt = undefined
            await recordActivity(ticket.id.value, "user_message", message.author.id, timestamp, {messageId:message.id})
        }
        return
    }

    if (timestamp > metrics.lastUserMessageAt && await isStaffMessage(message, ticket)) {
        const firstResponseForRequest = metrics.lastStaffResponseAt < metrics.lastUserMessageAt
        const responseTime = Math.max(0, timestamp - metrics.lastUserMessageAt)
        if (firstResponseForRequest) {
            if (metrics.firstStaffResponseAt === null) {
                metrics.firstStaffResponseAt = timestamp
                metrics.firstResponseMs = responseTime
            }
            metrics.responseCycleCount = (metrics.responseCycleCount ?? 0) + 1
            metrics.responseTotalMs += responseTime
            metrics.alertSent = false
            metrics.ownerDmSent = false
            metrics.alertNextAttemptAt = undefined
            metrics.ownerDmNextAttemptAt = undefined
        }
        metrics.lastStaffResponseAt = timestamp
        metrics.responseCount += 1
        if (!metrics.staffResponderId) metrics.staffResponderId = message.author.id
        await recordActivity(ticket.id.value, "staff_response", message.author.id, timestamp, {responseTimeMs:firstResponseForRequest ? responseTime : null, messageId:message.id})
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
    if (metrics.feedbackSent || (metrics.feedbackNextAttemptAt ?? 0) > Date.now()) return

    await recordActivity(ticket.id.value, "ticket_closed", opendiscord.client.client.user?.id ?? "bot", ticket.get("opendiscord:closed-on").value ?? Date.now())
    try {
        const creator = await opendiscord.client.client.users.fetch(creatorId)
        let staffLabel = "No staff response was recorded."
        if (metrics.staffResponderId) {
            const responder = await opendiscord.client.client.users.fetch(metrics.staffResponderId).catch(() => null)
            staffLabel = responder ? "The first recorded staff responder was **" + responder.username + "** (<@" + metrics.staffResponderId + ">)." : "The first recorded staff responder was <@" + metrics.staffResponderId + ">."
        }
        const message = "**BRAF Support – Feedback Request**\n\nYour ticket has been successfully closed.\n\n" + staffLabel + "\n\nWe would appreciate your feedback to help us maintain and improve our support standards.\n\nPlease take a moment to rate:\n\n1. **Staff Performance:** How would you rate the staff member who handled your ticket?\n2. **Support Experience:** How was your overall experience with our support team?\n3. **Overall System:** How would you rate the BRAF ticket support system?\n\nYour feedback is entirely optional and will be used to improve our services.\n\nThank you for your time and cooperation.\n\n**British Royal Armed Forces | Support Department**"
        await creator.send({content:message, components:buildFeedbackComponents(ticket.id.value, metrics.feedbackRatings ?? {})})
        metrics.feedbackSent = true
        metrics.feedbackNextAttemptAt = undefined
        await saveMetrics(ticket.id.value, metrics)
        await recordActivity(ticket.id.value, "feedback_requested", opendiscord.client.client.user?.id ?? "bot", Date.now())
    } catch (error) {
        metrics.feedbackAttemptCount = (metrics.feedbackAttemptCount ?? 0) + 1
        metrics.feedbackNextAttemptAt = Date.now() + 15 * 60 * 1000
        await saveMetrics(ticket.id.value, metrics)
        opendiscord.log("Unable to send BRAF ticket feedback DM; a retry is scheduled.", "warning", [
            {key:"ticketid", value:ticket.id.value, hidden:true},
            {key:"creatorid", value:creatorId, hidden:true},
            {key:"attempt", value:String(metrics.feedbackAttemptCount)}
        ])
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
    const collected:discord.Message[] = []
    let before:string | undefined
    for (let page = 0; page < 100; page++) {
        const batch = await channel.messages.fetch({limit:100, ...(before ? {before} : {})}).catch(() => null)
        if (!batch || batch.size === 0) break
        collected.push(...batch.values())
        const oldest = batch.reduce((value, message) => message.createdTimestamp < value.createdTimestamp ? message : value)
        if (oldest.createdTimestamp <= metrics.openedAt || batch.size < 100) break
        before = oldest.id
    }
    const ordered = collected.sort((a,b) => a.createdTimestamp - b.createdTimestamp)
    for (const message of ordered) await applyMessageToMetrics(message, ticket, metrics)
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
            if (!metrics.feedbackSent && (metrics.feedbackNextAttemptAt ?? 0) <= Date.now()) {
                await sendTicketFeedbackRequest(ticket)
            }
            continue
        }

        const unanswered = metrics.lastStaffResponseAt < metrics.lastUserMessageAt
        if (!unanswered) {
            await saveMetrics(ticket.id.value, metrics)
            continue
        }

        const elapsed = Date.now() - metrics.lastUserMessageAt
        const now = Date.now()
        if (!metrics.alertSent && elapsed >= INACTIVITY_ALERT_MS && (metrics.alertNextAttemptAt ?? 0) <= now) {
            const roleIds = getStaffRoleIds(ticket, guild)
            const mentions = roleIds.map((id) => "<@&" + id + ">").join(" ")
            const sent = await channel.send({
                content:(mentions ? mentions + "\n" : "") + "⏰ **BRAF Ticket Reminder**\nThis ticket has been awaiting a staff response for 8 hours. Please review and respond.",
                allowedMentions:{roles:roleIds}
            }).then(() => true).catch(() => false)
            if (sent) {
                metrics.alertSent = true
                metrics.alertNextAttemptAt = undefined
                await recordActivity(ticket.id.value, "eight_hour_staff_alert", opendiscord.client.client.user?.id ?? "bot", now)
            } else {
                metrics.alertNextAttemptAt = now + 15 * 60 * 1000
                opendiscord.log("Unable to send BRAF 8-hour ticket reminder; retry scheduled.", "warning", [{key:"ticketid", value:ticket.id.value, hidden:true}])
            }
        }

        if (!metrics.ownerDmSent && elapsed >= INACTIVITY_ALERT_MS + OWNER_ESCALATION_MS && (metrics.ownerDmNextAttemptAt ?? 0) <= now) {
            const ownerId = opendiscord.env.getVariable("BRAF_OWNER_USER_ID") ?? ""
            if (ownerId) {
                const owner = await opendiscord.client.client.users.fetch(ownerId).catch(() => null)
                const sent = owner ? await owner.send("⚠️ **BRAF Ticket Escalation**\n\nA ticket has remained unanswered for 13 hours, including the 8-hour staff reminder and the additional 5-hour waiting period.\n\n**Ticket:** " + channel.toString() + "\n**Creator:** <@" + creatorId + ">\n**Ticket type:** " + ticket.option.id.value).then(() => true).catch(() => false) : false
                if (sent) {
                    metrics.ownerDmSent = true
                    metrics.ownerDmNextAttemptAt = undefined
                    await recordActivity(ticket.id.value, "owner_escalation_dm", ownerId, now)
                } else {
                    metrics.ownerDmNextAttemptAt = now + 15 * 60 * 1000
                    opendiscord.log("Unable to send BRAF owner escalation DM; retry scheduled.", "warning", [{key:"ticketid", value:ticket.id.value, hidden:true}])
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
        void flushPendingActivityLogs()
        setInterval(() => {
            void monitorTickets()
            void flushPendingActivityLogs()
        }, MONITOR_INTERVAL_MS)
    }))
}
