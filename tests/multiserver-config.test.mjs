import test from "node:test"
import assert from "node:assert/strict"
import {
    resolveGuildGlobalAdminIds,
    resolveGuildOptionSettings,
    resolveGuildCategorySettings,
    resolveGuildRoleSettings,
    resolveGuildPermission
} from "../dist/src/data/framework/guildConfigResolver.js"

const primary = "100000000000000001"
const secondary = "200000000000000002"
const other = "300000000000000003"
const defaults = {
    admins:["braf-support-role"],
    readonlyAdmins:["braf-readonly-role"],
    categoryId:"braf-open-category"
}
const generalDefaults = {
    closedCategory:{enabled:true, categoryId:"braf-closed-category"},
    backupCategory:{enabled:true, categoryId:"braf-backup-category"},
    claimedCategories:[{user:"braf-staff", category:"braf-claimed-category"}]
}

test("primary guild keeps legacy BRAF settings when no override exists", () => {
    assert.deepEqual(resolveGuildGlobalAdminIds(primary, primary, {}, ["braf-admin"]), ["braf-admin"])
    assert.deepEqual(resolveGuildOptionSettings(primary, primary, undefined, defaults), defaults)
    assert.deepEqual(resolveGuildCategorySettings(primary, primary, undefined, generalDefaults), generalDefaults)
    assert.deepEqual(resolveGuildRoleSettings(primary, primary, undefined, {roles:["braf-role"], removeRolesOnAdd:[]}), {roles:["braf-role"], removeRolesOnAdd:[]})
})

test("external guild receives no BRAF roles or categories by default", () => {
    assert.deepEqual(resolveGuildGlobalAdminIds(secondary, primary, {}, ["braf-admin"]), [])
    assert.deepEqual(resolveGuildOptionSettings(secondary, primary, undefined, defaults), {admins:[], readonlyAdmins:[], categoryId:null})
    assert.deepEqual(resolveGuildCategorySettings(secondary, primary, undefined, generalDefaults), {
        closedCategory:{enabled:false, categoryId:""},
        backupCategory:{enabled:false, categoryId:""},
        claimedCategories:[]
    })
    assert.deepEqual(resolveGuildRoleSettings(secondary, primary, undefined, {roles:["braf-role"], removeRolesOnAdd:[]}), {roles:[], removeRolesOnAdd:[]})
})

test("external guild uses only its own configured roles and categories", () => {
    const settings = {
        globalAdmins:["secondary-admin"],
        permissions:{clear:"secondary-admin"},
        ticketOptions:{support:{admins:["secondary-support"], readonlyAdmins:["secondary-readonly"], categoryId:"secondary-open"}},
        roleOptions:{members:{roles:["secondary-member"], removeRolesOnAdd:["secondary-visitor"]}},
        ticketSystem:{
            closedCategory:{enabled:true, categoryId:"secondary-closed"},
            backupCategory:{enabled:false, categoryId:""},
            claimedCategories:[{user:"secondary-staff", category:"secondary-claimed"}]
        }
    }
    assert.deepEqual(resolveGuildGlobalAdminIds(secondary, primary, settings), ["secondary-admin"])
    assert.deepEqual(resolveGuildOptionSettings(secondary, primary, settings.ticketOptions.support, defaults), {
        admins:["secondary-support"], readonlyAdmins:["secondary-readonly"], categoryId:"secondary-open"
    })
    assert.deepEqual(resolveGuildCategorySettings(secondary, primary, settings.ticketSystem, generalDefaults), settings.ticketSystem)
    assert.deepEqual(resolveGuildRoleSettings(secondary, primary, settings.roleOptions.members, {roles:["braf-role"], removeRolesOnAdd:[]}), {
        roles:["secondary-member"], removeRolesOnAdd:["secondary-visitor"]
    })
    assert.equal(resolveGuildPermission(secondary, primary, settings, "clear", "admin"), "secondary-admin")
})

test("one external guild's overrides never leak into another guild", () => {
    const guildSettings = {
        [secondary]: {globalAdmins:["secondary-admin"], ticketOptions:{support:{admins:["secondary-support"]}}}
    }
    const otherSettings = guildSettings[other] ?? {}
    assert.deepEqual(resolveGuildGlobalAdminIds(other, primary, otherSettings), [])
    assert.deepEqual(resolveGuildOptionSettings(other, primary, otherSettings.ticketOptions?.support, defaults), {
        admins:[], readonlyAdmins:[], categoryId:null
    })
})

test("primary guild can explicitly disable its legacy open category", () => {
    assert.deepEqual(resolveGuildOptionSettings(primary, primary, {categoryId:null}, defaults), {
        admins:["braf-support-role"], readonlyAdmins:["braf-readonly-role"], categoryId:null
    })
})

test("guild permission overrides use safe per-guild defaults", () => {
    assert.equal(resolveGuildPermission(secondary, primary, {}, "close", "admin"), "admin")
    assert.equal(resolveGuildPermission(secondary, primary, {}, "close", "braf-role-id"), "admin")
    assert.equal(resolveGuildPermission(primary, primary, {}, "close", "braf-role-id"), "braf-role-id")
})
