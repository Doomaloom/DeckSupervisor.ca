import { request } from "../../http/request";

type Id = { id: string };
type Option = Id & { name: string };
type Appointment = Id & { staffId: string; displayName: string; programId: string };
export type StaffPlace = { centreId?: string | null; familyId?: string | null };
export type StaffScope = Id & StaffPlace;
export type StaffAppointments = {
    programmers: Array<Appointment & { own: boolean; scopes: StaffScope[] }>;
    supervisors: Array<Appointment & { scopeId: string; canRevoke: boolean }>;
    programs: Option[];
    centres: Array<Option & { familyIds: string[] }>;
    families: Option[];
};
export type StaffMatch = Id & { display_name: string };
export type StaffHold = Id & { reason: string; createdAt: string };
export type RegularList = StaffPlace & { from: string; to?: string | null };

const post = <T = void>(path: string, body: unknown) =>
    request<T>(path, { method: "POST", body });
const id = encodeURIComponent;
const regularLists = (staffId: string) => `/api/staff/${id(staffId)}/regular-lists`;

export const staffApi = {
    appointments: () => request<StaffAppointments>("/api/appointments"),
    search(programId: string, term: string) {
        const query = new URLSearchParams({ programId, term, limit: "25" });
        return request<{ staff: StaffMatch[] }>(`/api/staff/search?${query}`);
    },
    lists: (staffId: string) => request<{ lists: RegularList[] }>(regularLists(staffId)),
    replaceLists: (staffId: string, lists: Array<StaffPlace & { effectiveTo?: string }>) =>
        request<{ lists: RegularList[] }>(regularLists(staffId), { method: "PUT", body: { lists } }),
    save: (staff_ref: string, display_name: string, employment_status: string) =>
        post<{ staff: Id }>("/api/admin/staff", { staff_ref, display_name, employment_status }),
    link: (staffId: string, account_id: string) =>
        post<{ link: Id }>(`/api/admin/staff/${id(staffId)}/link`, { account_id }),
    retire: (linkId: string, reason: string) =>
        post(`/api/admin/staff-links/${id(linkId)}/retire`, { reason }),
    holds: () => request<{ holds: StaffHold[] }>("/api/admin/staff-link-holds"),
    resolve: (holdId: string) =>
        post(`/api/admin/staff-link-holds/${id(holdId)}/resolve`, { outcome: "resolved" }),
    appoint: (staff_id: string, program_id: string) =>
        post<{ staffRole: Id }>("/api/admin/appointments/programmers", { staff_id, program_id }),
    endAppointment: (roleId: string) =>
        post(`/api/admin/appointments/programmers/${id(roleId)}/end`, { reason: "appointment_ended" }),
    addScope: (staff_role_id: string, place: StaffPlace, effective_to?: string) =>
        post<{ scope: Id }>("/api/admin/management-scopes", {
            staff_role_id, effective_to,
            ...(place.centreId ? { centre_id: place.centreId } : { family_id: place.familyId }),
        }),
    endScope: (scopeId: string) =>
        post(`/api/admin/management-scopes/${id(scopeId)}/end`, { reason: "local_change" }),
    designate: (staff_id: string, program_id: string, scope_id: string) =>
        post<{ designation: Id }>("/api/appointments/supervisors", {
            staff_id, program_id, scope_id, part_time_confirmed: true,
        }),
    revoke: (designationId: string) =>
        post(`/api/appointments/supervisors/${id(designationId)}/revoke`, { reason: "citywide_revocation" }),
};
