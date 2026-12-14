package contract

import "strings"

// Details, save-state, class mutations and call records.

func plDetailsSaveStateScenarios() []Scenario {
	details := func(id, rest string) Request { return plRoute("details", by(id, rest)) }
	save := func(id, rest string) Request { return plRoute("save-state", by(id, rest)) }
	leaveHost := plStep(plRoute("leave", by("HOST", "")), 204)
	over := 1<<20 + 1
	big := func(route string) Request {
		r := plRoute(route, plBodyOf(`{"participantId":"{{VAR:HOST}}"`, "", over-4))
		r.WantBodyLen = over
		return r
	}
	const ov = `,"locationOverrides":{"Test Pool One":"North Pool"},"callbackPhoneNumber":"555-0100","ccEmail":"cc@example.test"`
	return []Scenario{
		// ---- details ----
		plSc("planner_details_host", plRoomWithGuest(), details("HOST", `,"locationOverrides":{"Test Pool Two":"South Pool"},"callbackPhoneNumber":"555-0111","ccEmail":"new-cc@example.test"`)),
		plSc("planner_details_normalized", plRoom(), details("HOST", `,"locationOverrides":{" Test Pool One ":" North Pool ","":"dropped","Blank":"  "},"callbackPhoneNumber":"  555-0111  ","ccEmail":"  new-cc@example.test  "`)),
		plSc("planner_details_omitted_fields_clear_everything", plRoom(), details("HOST", ``)),
		plSc("planner_details_null_overrides_clear", plRoom(), details("HOST", `,"locationOverrides":null,"callbackPhoneNumber":null,"ccEmail":null`)),
		plSc("planner_details_unknown_fields_ignored", plRoom(), details("HOST", ov+`,"extra":[1,2]`)),
		plSc("planner_details_guest_forbidden", plRoomWithGuest(), details("P2", ov)),
		plSc("planner_details_guest_forbidden_changes_nothing", append(plRoomWithGuest(), plStep(details("P2", `,"callbackPhoneNumber":"555-0199"`), 403)), plGet(plCodePath+"?participantId={{VAR:HOST}}")),
		plSc("planner_details_non_participant", plRoom(), plRoute("details", `{"participantId":"NOTAPARTICIPANT"`+ov+`}`)),
		plSc("planner_details_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/details", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_details_promoted_host_allowed", append(plRoomWithGuest(), leaveHost), details("P2", ov)),
		plSc("planner_details_old_host_after_leaving", append(plRoomWithGuest(), leaveHost), details("HOST", ov)),
		plSc("planner_details_padded_host_id_forbidden", plRoom(), plRoute("details", `{"participantId":" {{VAR:HOST}} "`+ov+`}`)),
		plSc("planner_details_invalid_json", plRoom(), plRoute("details", `{"participantId":`)),
		plSc("planner_details_empty_body", plRoom(), plRoute("details", ``)),
		plSc("planner_details_overrides_wrong_type", plRoom(), details("HOST", `,"locationOverrides":"north"`)),
		plSc("planner_details_override_value_wrong_type", plRoom(), details("HOST", `,"locationOverrides":{"Test Pool One":5}`)),
		plSc("planner_details_phone_wrong_type", plRoom(), details("HOST", `,"callbackPhoneNumber":5550100`)),
		plSc("planner_details_invalid_json_wins_over_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/details", `{`)),
		plSc("planner_details_body_over_1mib_accepted", plRoom(), big("details")),

		// ---- save-state ----
		plSc("planner_save_state_host_full", plRoom(), save("HOST", `,"classStatuses":{"K1":"keep","K2":"cancel"},"classLaneIndexes":{"K1":3,"K3":4},"classMoves":{"K1":{"plannedMoveType":"new_time","plannedMoveTime":"6:00 PM"},"K2":{"plannedMoveType":"target_class","plannedMoveTargetClassKey":"K3"}},"classBarcodeCancelledAt":{"K3":"2026-02-01T09:00:00Z"},"callRecords":{"REC-1":{"status":"done","notes":"called"},"REC-2":{"completedAt":"2026-02-01"}},"locationOverrides":{"Test Pool One":"East Pool"},"callbackPhoneNumber":"555-0122"`)),
		plSc("planner_save_state_guest_keeps_host_details", plRoomWithGuest(), save("P2", `,"classStatuses":{"K1":"keep"},"locationOverrides":{"Test Pool One":"Guest Pool"},"callbackPhoneNumber":"555-0199"`)),
		plSc("planner_save_state_host_empty_clears_details", plRoom(), save("HOST", ``)),
		plSc("planner_save_state_host_leaves_cc_email", plRoom(), save("HOST", `,"callbackPhoneNumber":"555-0122","ccEmail":"ignored@example.test"`)),
		plSc("planner_save_state_empty_status_ignored", plRoom(), save("HOST", `,"classStatuses":{"K2":""}`)),
		plSc("planner_save_state_negative_lane_ignored", plRoom(), save("HOST", `,"classLaneIndexes":{"K2":-3}`)),
		plSc("planner_save_state_unknown_classes_ignored", plRoom(), save("HOST", `,"classStatuses":{"NOPE":"keep"},"classLaneIndexes":{"NOPE":2},"classMoves":{"NOPE":{"plannedMoveType":"new_time"}},"classBarcodeCancelledAt":{"NOPE":"x"}`)),
		plSc("planner_save_state_unknown_call_record_skipped", plRoom(), save("HOST", `,"callRecords":{"NOPE":{"status":"done"}}`)),
		plSc("planner_save_state_move_rules", plRoom(), save("HOST", `,"classMoves":{"K1":{"plannedMoveType":" new_time ","plannedMoveTime":" 6:00 PM ","plannedMoveTargetClassKey":"K3"},"K2":{"plannedMoveType":"bogus","plannedMoveTime":"7:00 PM"},"K3":{}}`)),
		plSc("planner_save_state_barcode_trimmed_and_cleared", plRoom(), save("HOST", `,"classBarcodeCancelledAt":{"K1":"  2026-02-01  ","K2":""}`)),
		plSc("planner_save_state_call_record_null_fields_unchanged", plRoom(), save("HOST", `,"callRecords":{"REC-2":{"status":null,"notes":null}}`)),
		plSc("planner_save_state_non_participant", plRoom(), plRoute("save-state", `{"participantId":"NOTAPARTICIPANT","classStatuses":{"K1":"keep"}}`)),
		plSc("planner_save_state_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/save-state", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_save_state_invalid_json", plRoom(), plRoute("save-state", `{`)),
		plSc("planner_save_state_empty_body", plRoom(), plRoute("save-state", ``)),
		plSc("planner_save_state_statuses_wrong_type", plRoom(), save("HOST", `,"classStatuses":["keep"]`)),
		plSc("planner_save_state_lane_wrong_type", plRoom(), save("HOST", `,"classLaneIndexes":{"K1":"2"}`)),
		plSc("planner_save_state_call_records_wrong_type", plRoom(), save("HOST", `,"callRecords":{"REC-1":"done"}`)),
		plSc("planner_save_state_unknown_fields_ignored", plRoom(), save("HOST", `,"classStatuses":{"K1":"keep"},"surprise":{"deep":[1]}`)),
		plSc("planner_save_state_promoted_host_sets_details", append(plRoomWithGuest(), leaveHost), save("P2", `,"callbackPhoneNumber":"555-0133"`)),
		plSc("planner_save_state_body_over_1mib_accepted", plRoom(), big("save-state")),
	}
}

func plClassScenarios() []Scenario {
	status := func(id, rest string) Request { return plRoute("class-status", by(id, rest)) }
	lanes := func(id, rest string) Request { return plRoute("class-lanes", by(id, rest)) }
	move := func(id, rest string) Request { return plRoute("class-move", by(id, rest)) }
	meta := func(id, rest string) Request { return plRoute("class-metadata", by(id, rest)) }
	closeHost := plStep(plRoute("close", by("HOST", "")), 204)
	over := 1<<20 + 1
	big := func(route string) Request {
		r := plRoute(route, plBodyOf(`{"participantId":"{{VAR:HOST}}","classKey":"K1","status":"keep"`, "", over-4))
		r.WantBodyLen = over
		return r
	}
	moveThen := func(rest string) []Step {
		return append(plRoomWithGuest(), plStep(move("HOST", `,"classKey":"K1"`+rest), 200))
	}
	const longStatus = "0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789"
	return []Scenario{
		// ---- class-status ----
		plSc("planner_class_status_host", plRoomWithGuest(), status("HOST", `,"classKey":"K1","status":"keep"`)),
		plSc("planner_class_status_guest", plRoomWithGuest(), status("P2", `,"classKey":"K3","status":"move"`)),
		plSc("planner_class_status_second_writer_wins", append(plRoomWithGuest(), plStep(status("HOST", `,"classKey":"K1","status":"keep"`), 200)), status("P2", `,"classKey":"K1","status":"cancel"`)),
		plSc("planner_class_status_empty_status_clears", plRoom(), status("HOST", `,"classKey":"K2","status":""`)),
		plSc("planner_class_status_missing_status_clears", plRoom(), status("HOST", `,"classKey":"K2"`)),
		plSc("planner_class_status_not_trimmed_not_validated", plRoom(), status("HOST", `,"classKey":"K1","status":"  anything goes  "`)),
		plSc("planner_class_status_long_text_accepted", plRoom(), status("HOST", `,"classKey":"K1","status":"`+strings.Repeat(longStatus, 20)+`"`)),
		plSc("planner_class_status_unknown_class", plRoom(), status("HOST", `,"classKey":"NOPE","status":"keep"`)),
		plSc("planner_class_status_missing_class_key", plRoom(), status("HOST", `,"status":"keep"`)),
		plSc("planner_class_status_class_key_case_sensitive", plRoom(), status("HOST", `,"classKey":"k1","status":"keep"`)),
		plSc("planner_class_status_non_participant", plRoom(), plRoute("class-status", `{"participantId":"NOTAPARTICIPANT","classKey":"K1","status":"keep"}`)),
		plSc("planner_class_status_non_participant_unknown_class", plRoom(), plRoute("class-status", `{"participantId":"NOTAPARTICIPANT","classKey":"NOPE","status":"keep"}`)),
		plSc("planner_class_status_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/class-status", `{"participantId":"NOTAPARTICIPANT","classKey":"K1"}`)),
		plSc("planner_class_status_closed_share", append(plRoom(), closeHost), status("HOST", `,"classKey":"K1","status":"keep"`)),
		plSc("planner_class_status_participant_who_left", append(plRoomWithGuest(), plStep(plRoute("leave", by("P2", "")), 204)), status("P2", `,"classKey":"K1","status":"keep"`)),
		plSc("planner_class_status_invalid_json", plRoom(), plRoute("class-status", `{"classKey":`)),
		plSc("planner_class_status_empty_body", plRoom(), plRoute("class-status", ``)),
		plSc("planner_class_status_status_wrong_type", plRoom(), status("HOST", `,"classKey":"K1","status":3`)),
		plSc("planner_class_status_trailing_data_accepted", plRoom(), plRoute("class-status", by("HOST", `,"classKey":"K1","status":"keep"`)+`!`)),
		plSc("planner_class_status_body_over_1mib_accepted", plRoom(), big("class-status")),

		// ---- class-lanes ----
		plSc("planner_class_lanes_host", plRoomWithGuest(), lanes("HOST", `,"classLaneIndexes":{"K1":2,"K2":0}`)),
		plSc("planner_class_lanes_guest", plRoomWithGuest(), lanes("P2", `,"classLaneIndexes":{"K3":5}`)),
		plSc("planner_class_lanes_negative_becomes_zero", plRoom(), lanes("HOST", `,"classLaneIndexes":{"K3":-4}`)),
		plSc("planner_class_lanes_large_value", plRoom(), lanes("HOST", `,"classLaneIndexes":{"K3":9223372036854775807}`)),
		plSc("planner_class_lanes_empty_map_no_version_change", plRoom(), lanes("HOST", `,"classLaneIndexes":{}`)),
		plSc("planner_class_lanes_missing_field_no_version_change", plRoom(), lanes("HOST", ``)),
		plSc("planner_class_lanes_unknown_keys_no_version_change", plRoom(), lanes("HOST", `,"classLaneIndexes":{"NOPE":2}`)),
		plSc("planner_class_lanes_known_and_unknown_keys", plRoom(), lanes("HOST", `,"classLaneIndexes":{"NOPE":2,"K2":7}`)),
		plSc("planner_class_lanes_non_participant", plRoom(), plRoute("class-lanes", `{"participantId":"NOTAPARTICIPANT","classLaneIndexes":{"K1":1}}`)),
		plSc("planner_class_lanes_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/class-lanes", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_class_lanes_closed_share", append(plRoom(), closeHost), lanes("HOST", `,"classLaneIndexes":{"K1":1}`)),
		plSc("planner_class_lanes_invalid_json", plRoom(), plRoute("class-lanes", `{`)),
		plSc("planner_class_lanes_empty_body", plRoom(), plRoute("class-lanes", ``)),
		plSc("planner_class_lanes_value_string", plRoom(), lanes("HOST", `,"classLaneIndexes":{"K1":"2"}`)),
		plSc("planner_class_lanes_value_fraction", plRoom(), lanes("HOST", `,"classLaneIndexes":{"K1":1.5}`)),
		plSc("planner_class_lanes_value_overflow", plRoom(), lanes("HOST", `,"classLaneIndexes":{"K1":99999999999999999999}`)),
		plSc("planner_class_lanes_map_wrong_type", plRoom(), lanes("HOST", `,"classLaneIndexes":[1]`)),
		plSc("planner_class_lanes_body_over_1mib_accepted", plRoom(), big("class-lanes")),

		// ---- class-move ----
		plSc("planner_class_move_new_time", plRoomWithGuest(), move("HOST", `,"classKey":"K1","plannedMoveType":"new_time","plannedMoveTime":"6:00 PM"`)),
		plSc("planner_class_move_new_time_drops_target", plRoom(), move("HOST", `,"classKey":"K1","plannedMoveType":"new_time","plannedMoveTime":"6:00 PM","plannedMoveTargetClassKey":"K3"`)),
		plSc("planner_class_move_target_class", plRoom(), move("HOST", `,"classKey":"K1","plannedMoveType":"target_class","plannedMoveTargetClassKey":"K3"`)),
		plSc("planner_class_move_target_class_drops_time", plRoom(), move("HOST", `,"classKey":"K1","plannedMoveType":"target_class","plannedMoveTime":"6:00 PM","plannedMoveTargetClassKey":"K3"`)),
		plSc("planner_class_move_target_not_checked_against_classes", plRoom(), move("HOST", `,"classKey":"K1","plannedMoveType":"target_class","plannedMoveTargetClassKey":"NOT-A-CLASS"`)),
		plSc("planner_class_move_unknown_type_clears", plRoom(), move("HOST", `,"classKey":"K1","plannedMoveType":"bogus","plannedMoveTime":"6:00 PM","plannedMoveTargetClassKey":"K3"`)),
		plSc("planner_class_move_type_is_case_sensitive", plRoom(), move("HOST", `,"classKey":"K1","plannedMoveType":"NEW_TIME","plannedMoveTime":"6:00 PM"`)),
		plSc("planner_class_move_values_trimmed", plRoom(), move("HOST", `,"classKey":"K1","plannedMoveType":"  new_time  ","plannedMoveTime":"  6:00 PM  "`)),
		plSc("planner_class_move_missing_fields_clear_existing_move", moveThen(`,"plannedMoveType":"new_time","plannedMoveTime":"6:00 PM"`), move("P2", `,"classKey":"K1"`)),
		plSc("planner_class_move_second_writer_replaces", moveThen(`,"plannedMoveType":"new_time","plannedMoveTime":"6:00 PM"`), move("P2", `,"classKey":"K1","plannedMoveType":"target_class","plannedMoveTargetClassKey":"K3"`)),
		plSc("planner_class_move_unknown_class", plRoom(), move("HOST", `,"classKey":"NOPE","plannedMoveType":"new_time"`)),
		plSc("planner_class_move_non_participant", plRoom(), plRoute("class-move", `{"participantId":"NOTAPARTICIPANT","classKey":"K1","plannedMoveType":"new_time"}`)),
		plSc("planner_class_move_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/class-move", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_class_move_closed_share", append(plRoom(), closeHost), move("HOST", `,"classKey":"K1"`)),
		plSc("planner_class_move_invalid_json", plRoom(), plRoute("class-move", `{`)),
		plSc("planner_class_move_empty_body", plRoom(), plRoute("class-move", ``)),
		plSc("planner_class_move_type_wrong_type", plRoom(), move("HOST", `,"classKey":"K1","plannedMoveType":1`)),
		plSc("planner_class_move_null_fields_clear", plRoom(), move("HOST", `,"classKey":"K1","plannedMoveType":null,"plannedMoveTime":null`)),
		plSc("planner_class_move_body_over_1mib_accepted", plRoom(), big("class-move")),

		// ---- class-metadata ----
		plSc("planner_class_metadata_host", plRoomWithGuest(), meta("HOST", `,"classKey":"K1","barcodeCancelledAt":"2026-02-01T09:00:00Z"`)),
		plSc("planner_class_metadata_guest", plRoomWithGuest(), meta("P2", `,"classKey":"K2","barcodeCancelledAt":"2026-02-02"`)),
		plSc("planner_class_metadata_trimmed", plRoom(), meta("HOST", `,"classKey":"K1","barcodeCancelledAt":"  2026-02-01  "`)),
		plSc("planner_class_metadata_empty_clears", append(plRoom(), plStep(meta("HOST", `,"classKey":"K1","barcodeCancelledAt":"2026-02-01"`), 200)), meta("HOST", `,"classKey":"K1","barcodeCancelledAt":""`)),
		plSc("planner_class_metadata_missing_field_clears_but_bumps_version", plRoom(), meta("HOST", `,"classKey":"K1"`)),
		plSc("planner_class_metadata_free_text_accepted", plRoom(), meta("HOST", `,"classKey":"K1","barcodeCancelledAt":"not a date"`)),
		plSc("planner_class_metadata_unknown_class", plRoom(), meta("HOST", `,"classKey":"NOPE","barcodeCancelledAt":"2026-02-01"`)),
		plSc("planner_class_metadata_non_participant", plRoom(), plRoute("class-metadata", `{"participantId":"NOTAPARTICIPANT","classKey":"K1"}`)),
		plSc("planner_class_metadata_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/class-metadata", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_class_metadata_closed_share", append(plRoom(), closeHost), meta("HOST", `,"classKey":"K1"`)),
		plSc("planner_class_metadata_invalid_json", plRoom(), plRoute("class-metadata", `{`)),
		plSc("planner_class_metadata_empty_body", plRoom(), plRoute("class-metadata", ``)),
		plSc("planner_class_metadata_wrong_type", plRoom(), meta("HOST", `,"classKey":"K1","barcodeCancelledAt":20260201`)),
		plSc("planner_class_metadata_body_over_1mib_accepted", plRoom(), big("class-metadata")),
	}
}

func plCallRecordScenarios() []Scenario {
	rec := func(id, record, update string) Request {
		return plRoute("call-record", by(id, `,"participantRecordId":"`+record+`","update":`+update))
	}
	over := 1<<20 + 1
	return []Scenario{
		plSc("planner_call_record_status_and_notes", plRoomWithGuest(), rec("HOST", "REC-1", `{"status":"called","notes":"left a message for the family"}`)),
		plSc("planner_call_record_guest", plRoomWithGuest(), rec("P2", "REC-2", `{"completedAt":"2026-02-01"}`)),
		plSc("planner_call_record_every_field", plRoom(), rec("HOST", "REC-1", `{"status":"done","notes":"n","offeredAlternativeClassKey":"K2","acceptedAlternativeClassKey":"K3","completedAt":"c","emailSentAt":"e","withdrawRefundAt":"w","refundReceiptSentAt":"r","reRegisteredAt":"rr","registrationConfirmationSentAt":"rc"}`)),
		plSc("planner_call_record_empty_string_clears", plRoom(), rec("HOST", "REC-2", `{"notes":"","offeredAlternativeClassKey":""}`)),
		plSc("planner_call_record_empty_update_bumps_version", plRoom(), rec("HOST", "REC-1", `{}`)),
		plSc("planner_call_record_null_fields_unchanged", plRoom(), rec("HOST", "REC-2", `{"status":null,"notes":null}`)),
		plSc("planner_call_record_missing_update_bumps_version", plRoom(), plRoute("call-record", by("HOST", `,"participantRecordId":"REC-1"`))),
		plSc("planner_call_record_unknown_update_fields_ignored", plRoom(), rec("HOST", "REC-1", `{"status":"x","participantId":"PT9","classKey":"K9"}`)),
		plSc("planner_call_record_values_not_validated_or_trimmed", plRoom(), rec("HOST", "REC-1", `{"status":"  whatever  ","offeredAlternativeClassKey":"NOT-A-CLASS"}`)),
		plSc("planner_call_record_second_writer_wins", append(plRoomWithGuest(), plStep(rec("HOST", "REC-1", `{"status":"called"}`), 200)), rec("P2", "REC-1", `{"status":"done"}`)),
		plSc("planner_call_record_unknown_record", plRoom(), rec("HOST", "NOPE", `{"status":"x"}`)),
		plSc("planner_call_record_missing_record_id", plRoom(), plRoute("call-record", by("HOST", `,"update":{"status":"x"}`))),
		plSc("planner_call_record_record_id_case_sensitive", plRoom(), rec("HOST", "rec-1", `{"status":"x"}`)),
		plSc("planner_call_record_non_participant", plRoom(), plRoute("call-record", `{"participantId":"NOTAPARTICIPANT","participantRecordId":"REC-1","update":{"status":"x"}}`)),
		plSc("planner_call_record_unknown_code", nil, plPost("/api/planner-shares/NOSUCH/call-record", `{"participantId":"NOTAPARTICIPANT"}`)),
		plSc("planner_call_record_closed_share", append(plRoom(), plStep(plRoute("close", by("HOST", "")), 204)), rec("HOST", "REC-1", `{"status":"x"}`)),
		plSc("planner_call_record_participant_who_left", append(plRoomWithGuest(), plStep(plRoute("leave", by("P2", "")), 204)), rec("P2", "REC-1", `{"status":"x"}`)),
		plSc("planner_call_record_invalid_json", plRoom(), plRoute("call-record", `{"update":`)),
		plSc("planner_call_record_empty_body", plRoom(), plRoute("call-record", ``)),
		plSc("planner_call_record_update_wrong_type", plRoom(), plRoute("call-record", by("HOST", `,"participantRecordId":"REC-1","update":"done"`))),
		plSc("planner_call_record_field_wrong_type", plRoom(), rec("HOST", "REC-1", `{"status":5}`)),
		plSc("planner_call_record_body_over_1mib_accepted", plRoom(), func() Request {
			r := plRoute("call-record", plBodyOf(`{"participantId":"{{VAR:HOST}}","participantRecordId":"REC-1","update":{"status":"x"}`, "", over-4))
			r.WantBodyLen = over
			return r
		}()),
	}
}

func plWrongVerbScenarios() []Scenario {
	routes := []string{"join", "leave", "heartbeat", "close", "details", "save-state", "class-status", "class-lanes", "class-metadata", "class-move", "call-record"}
	var list []Scenario
	for _, route := range routes {
		list = append(list, plSc("planner_wrong_verb_get_"+strings.ReplaceAll(route, "-", "_"), nil, plGet("/api/planner-shares/NOSUCH/"+route)))
	}
	list = append(list,
		plSc("planner_wrong_verb_put_join", nil, Request{Method: "PUT", Path: "/api/planner-shares/NOSUCH/join", Header: plHeaders(), Body: `{}`}),
		plSc("planner_wrong_verb_post_get_share", nil, plPost("/api/planner-shares/NOSUCH", `{}`)),
		plSc("planner_wrong_verb_delete_share", nil, Request{Method: "DELETE", Path: "/api/planner-shares/NOSUCH", Header: plHeaders()}),
		plSc("planner_wrong_verb_head_share", plRoom(), Request{Method: "HEAD", Path: plCodePath + "?participantId={{VAR:HOST}}", Header: map[string]string{"Origin": plOrigin}}),
		plSc("planner_share_path_trailing_slash", plRoom(), plGet(plCodePath+"/?participantId={{VAR:HOST}}")),
		plSc("planner_share_unknown_subroute", plRoom(), plPost(plCodePath+"/no-such-action", by("HOST", ""))),
	)
	return list
}
