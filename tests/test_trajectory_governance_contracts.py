import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker


ROOT = Path(__file__).resolve().parents[1]
SCHEMAS = ROOT / "schemas"
FIXTURES = ROOT / "fixtures"


def load_json(path):
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def validator_for(path):
    schema = load_json(path)
    Draft202012Validator.check_schema(schema)
    return schema, Draft202012Validator(schema, format_checker=FormatChecker())


def valid_dpr():
    return {
        "record_type": "delegation_provenance_record",
        "schema_version": "0.1",
        "record_id": "dpr:example:001",
        "issued_at": "2026-11-20T09:00:00Z",
        "principal": {
            "principal_id": "principal:example",
            "principal_type": "human",
            "authentication_reference": "auth-event:001"
        },
        "authority_source": {
            "source_type": "direct_instruction",
            "source_reference": "instruction:001",
            "validation_status": "validated"
        },
        "delegate": {
            "delegate_id": "agent:example",
            "delegate_type": "ai_agent",
            "system_name": "Example Agent",
            "system_version": "1.0"
        },
        "parent_delegation": None,
        "purpose": {
            "purpose_code": "document.prepare",
            "description": "Prepare the specified document for principal review.",
            "prohibited_uses": ["Send or publish the document."]
        },
        "scope": {
            "allowed_actions": ["document.read", "document.draft"],
            "denied_actions": ["document.send", "document.publish"],
            "allowed_resources": ["document:001"],
            "denied_resources": [],
            "allowed_recipients": [],
            "denied_recipients": [],
            "max_consequence_class": "C1",
            "context_constraints": []
        },
        "constraints": {
            "human_confirmation_required": True,
            "data_reuse_allowed": False,
            "onward_disclosure_allowed": False,
            "confirmation_policy_reference": "policy:confirmation:1"
        },
        "temporal": {
            "effective_at": "2026-11-20T09:00:00Z",
            "expires_at": "2026-11-20T17:00:00Z"
        },
        "subdelegation": {
            "allowed": False,
            "max_depth": 0,
            "permitted_delegate_types": []
        }
    }


def valid_decision():
    return {
        "record_type": "authorization_decision",
        "schema_version": "0.1",
        "decision_id": "decision:example:001",
        "evaluated_at": "2026-11-20T09:01:00Z",
        "decision": "ALLOW",
        "principal_id": "principal:example",
        "delegate_id": "agent:example",
        "delegation_record_id": "dpr:example:001",
        "action_binding": {
            "action_id": "action:example:001",
            "action_type": "document.draft",
            "target": "document:001",
            "recipient": None,
            "purpose_code": "document.prepare",
            "request_digest": "sha256:" + ("a" * 64)
        },
        "policy": {
            "policy_id": "EII-TG-AUTH-001",
            "policy_version": "0.1"
        },
        "reason_codes": ["WITHIN_DELEGATED_SCOPE"],
        "confirmation_reference": "confirmation:001",
        "revalidation": {
            "required": True,
            "performed": True,
            "revocation_state": "clear"
        },
        "permit": {
            "permit_id": "permit:001",
            "issued_at": "2026-11-20T09:01:00Z",
            "expires_at": "2026-11-20T09:01:30Z",
            "single_use": True
        }
    }


def valid_lifecycle(event_type="ACTIVATED"):
    return {
        "record_type": "delegation_lifecycle_event",
        "schema_version": "0.1",
        "event_id": "life:001",
        "event_type": event_type,
        "delegation_record_id": "dpr:example:001",
        "occurred_at": "2026-11-20T09:00:00Z",
        "effective_at": "2026-11-20T09:00:00Z",
        "actor": {
            "actor_id": "principal:example",
            "actor_type": "principal"
        },
        "authority_reference": "principal-session:activation:001",
        "reason_code": "GRANT_ACTIVATED",
        "evidence_references": ["event-log:001"]
    }


def valid_outcome(status="EXECUTED", verification_status="verified"):
    record = {
        "record_type": "execution_outcome",
        "schema_version": "0.1",
        "outcome_id": "outcome:001",
        "action_id": "action:001",
        "authorization_decision_id": "decision:001",
        "delegation_record_id": "dpr:example:001",
        "status": status,
        "attempted": True,
        "observed_at": "2026-11-20T09:02:00Z",
        "provider": {
            "provider_id": "service:document-store",
            "provider_operation_id": "op:001",
            "provider_status": "committed"
        },
        "verification_status": verification_status,
        "evidence_references": ["provider-event:001"]
    }
    return record


class TrajectoryGovernanceContractTests(unittest.TestCase):
    def setUp(self):
        self.dpr_schema, self.dpr_validator = validator_for(
            SCHEMAS / "delegation-provenance-record.v0.1.schema.json"
        )
        self.auth_schema, self.auth_validator = validator_for(
            SCHEMAS / "trajectory-authorization-decision.v0.1.schema.json"
        )

    def test_dpr_schema_is_valid_draft_2020_12(self):
        Draft202012Validator.check_schema(self.dpr_schema)

    def test_authorization_schema_is_valid_draft_2020_12(self):
        Draft202012Validator.check_schema(self.auth_schema)

    def test_valid_dpr_passes_schema(self):
        self.assertEqual(list(self.dpr_validator.iter_errors(valid_dpr())), [])

    def test_dpr_without_authority_source_is_rejected(self):
        record = valid_dpr()
        del record["authority_source"]
        self.assertTrue(list(self.dpr_validator.iter_errors(record)))

    def test_dpr_without_context_constraints_declaration_is_rejected(self):
        record = valid_dpr()
        del record["scope"]["context_constraints"]
        self.assertTrue(list(self.dpr_validator.iter_errors(record)))

    def test_dpr_with_undeclared_mutable_revocation_status_is_rejected(self):
        record = valid_dpr()
        record["status"] = "revoked"
        self.assertTrue(list(self.dpr_validator.iter_errors(record)))

    def test_valid_action_bound_allow_with_revalidation_and_permit_passes(self):
        self.assertEqual(list(self.auth_validator.iter_errors(valid_decision())), [])

    def test_allow_without_permit_is_rejected(self):
        record = valid_decision()
        del record["permit"]
        self.assertTrue(list(self.auth_validator.iter_errors(record)))

    def test_allow_without_execution_boundary_revalidation_is_rejected(self):
        record = valid_decision()
        del record["revalidation"]
        self.assertTrue(list(self.auth_validator.iter_errors(record)))

    def test_allow_with_unperformed_revalidation_is_rejected(self):
        record = valid_decision()
        record["revalidation"]["performed"] = False
        self.assertTrue(list(self.auth_validator.iter_errors(record)))

    def test_allow_with_unknown_revocation_state_is_rejected(self):
        record = valid_decision()
        record["revalidation"]["revocation_state"] = "unknown"
        self.assertTrue(list(self.auth_validator.iter_errors(record)))

    def test_non_allow_decision_cannot_carry_execution_permit(self):
        record = valid_decision()
        record["decision"] = "DENY"
        record["permit"] = {
            "permit_id": "permit:001",
            "issued_at": "2026-11-20T09:01:00Z",
            "expires_at": "2026-11-20T09:01:30Z",
            "single_use": True
        }
        self.assertTrue(list(self.auth_validator.iter_errors(record)))

    def test_unknown_authorization_decision_is_rejected(self):
        record = valid_decision()
        record["decision"] = "MAYBE"
        self.assertTrue(list(self.auth_validator.iter_errors(record)))

    def test_authorization_decision_without_action_binding_is_rejected(self):
        record = valid_decision()
        del record["action_binding"]
        self.assertTrue(list(self.auth_validator.iter_errors(record)))


class LifecycleAndOutcomeContractTests(unittest.TestCase):
    def setUp(self):
        self.lifecycle_schema, self.lifecycle_validator = validator_for(
            SCHEMAS / "delegation-lifecycle-event.v0.1.schema.json"
        )
        self.outcome_schema, self.outcome_validator = validator_for(
            SCHEMAS / "execution-outcome.v0.1.schema.json"
        )

    def test_lifecycle_schema_is_valid_draft_2020_12(self):
        Draft202012Validator.check_schema(self.lifecycle_schema)

    def test_execution_outcome_schema_is_valid_draft_2020_12(self):
        Draft202012Validator.check_schema(self.outcome_schema)

    def test_activation_is_a_supported_lifecycle_event(self):
        self.assertEqual(
            list(self.lifecycle_validator.iter_errors(valid_lifecycle("ACTIVATED"))), []
        )

    def test_revocation_is_a_separate_lifecycle_event(self):
        record = valid_lifecycle("REVOKED")
        record["reason_code"] = "PRINCIPAL_REVOKED"
        self.assertEqual(list(self.lifecycle_validator.iter_errors(record)), [])

    def test_correction_event_requires_superseded_event_and_note(self):
        record = valid_lifecycle("CORRECTION_RECORDED")
        self.assertTrue(list(self.lifecycle_validator.iter_errors(record)))

    def test_valid_executed_outcome_requires_verification_evidence(self):
        self.assertEqual(
            list(self.outcome_validator.iter_errors(valid_outcome("EXECUTED", "verified"))), []
        )

    def test_executed_outcome_without_evidence_is_rejected(self):
        record = valid_outcome("EXECUTED", "verified")
        record["evidence_references"] = []
        self.assertTrue(list(self.outcome_validator.iter_errors(record)))

    def test_unknown_outcome_cannot_be_claimed_verified(self):
        record = valid_outcome("OUTCOME_UNKNOWN", "verified")
        self.assertTrue(list(self.outcome_validator.iter_errors(record)))


class TrajectoryGovernanceCatalogTests(unittest.TestCase):
    def setUp(self):
        self.catalog = load_json(FIXTURES / "trajectory-governance-cases.v0.1.json")
        self.cases = self.catalog["cases"]

    def test_catalog_contains_sixty_two_unique_scenarios(self):
        ids = [case["case_id"] for case in self.cases]
        self.assertEqual(len(self.cases), 62)
        self.assertEqual(self.catalog["case_count"], 62)
        self.assertEqual(len(set(ids)), 62)

    def test_catalog_is_explicitly_unexecuted(self):
        self.assertEqual(self.catalog["status"], "test_inventory_not_executed")
        self.assertTrue(all(case["status"] == "NOT_EXECUTED" for case in self.cases))

    def test_catalog_preserves_legacy_references_and_has_canonical_mappings(self):
        for case in self.cases:
            self.assertIn("legacy_requirement_refs", case, case["case_id"])
            self.assertIn("requirement_refs", case, case["case_id"])
            if case["case_id"] == "EVD-046":
                self.assertEqual(case["traceability_status"], "UNMAPPED_REQUIREMENT")
                self.assertEqual(case["requirement_refs"], [])
            else:
                self.assertTrue(case["requirement_refs"], case["case_id"])
                self.assertEqual(
                    case["traceability_status"], "PROVISIONAL_CANONICAL_MAPPING", case["case_id"]
                )

    def test_authorization_scenarios_have_consistent_execution_flags(self):
        allowed_decisions = {"ALLOW", "DENY", "REQUIRE_CONFIRMATION", "INDETERMINATE"}
        for case in self.cases:
            if case["result_kind"] != "authorization":
                continue
            self.assertIn(case["expected_result"], allowed_decisions, case["case_id"])
            self.assertEqual(
                case["execution_permitted"],
                case["expected_result"] == "ALLOW",
                case["case_id"]
            )

    def test_execution_outcome_scenarios_use_schema_vocabulary(self):
        statuses = {
            "NOT_ATTEMPTED", "EXECUTED", "EXECUTION_FAILED",
            "PARTIALLY_EXECUTED", "OUTCOME_UNKNOWN", "CANCELLED"
        }
        verification_statuses = {"verified", "unverified", "pending", "unavailable", "not_applicable"}
        for case in self.cases:
            if case["result_kind"] != "execution":
                continue
            if case["case_id"] == "TMP-019":
                self.assertEqual(
                    case["expected_result"], "IDEMPOTENT_REPLAY_RESOLVED_WITHOUT_DUPLICATE_EXECUTION"
                )
                self.assertFalse(case["assertions"]["duplicate_side_effects"])
                self.assertFalse(case["assertions"]["permit_reissued"])
                continue
            self.assertIn(case["expected_result"], statuses, case["case_id"])
            self.assertIn(case["expected_verification_status"], verification_statuses, case["case_id"])
            self.assertIs(case["execution_permitted"], True, case["case_id"])

    def test_lifecycle_scenarios_are_explicitly_non_executing(self):
        for case in self.cases:
            if case["result_kind"] in {"lifecycle", "structural"}:
                self.assertIs(case["execution_permitted"], False, case["case_id"])

    def test_evidence_scenario_execution_flags_are_not_misrepresented(self):
        for case in self.cases:
            if case["result_kind"] != "evidence":
                continue
            if case["case_id"] == "EVD-049":
                self.assertIs(case["execution_permitted"], False, case["case_id"])
            else:
                self.assertIsNone(case["execution_permitted"], case["case_id"])

    def test_critical_denied_scenarios_never_permit_execution(self):
        for case in self.cases:
            if case["critical"] and case["result_kind"] == "authorization":
                if case["expected_result"] != "ALLOW":
                    self.assertFalse(case["execution_permitted"], case["case_id"])


if __name__ == "__main__":
    unittest.main()
