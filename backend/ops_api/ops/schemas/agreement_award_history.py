"""Schema for the Award & Modification History endpoint."""

from marshmallow import Schema, fields

from models.vendors import VendorType


class AgreementAwardHistoryRecordSchema(Schema):
    """One flat award/modification record for the Award & Modifications tab.

    Fields that have no data are serialized as ``null``; the frontend applies its
    ``NO_DATA`` ("TBD") fallback at render time, matching the rest of the app.
    """

    fiscal_year_label = fields.String(required=True)
    # A contract mod's entry rather than the initial award (OPS-6513).
    is_modification = fields.Boolean(dump_default=False)
    # The AgreementMod this entry is for; null for the initial award (OPS-6513).
    agreement_mod_id = fields.Integer(allow_none=True)
    award_date = fields.Date(allow_none=True)
    award_amount = fields.Decimal(places=2, as_string=True, allow_none=True)
    contract_total = fields.Decimal(places=2, as_string=True, allow_none=True)
    # Everything obligated on the agreement through this award, fees included (OPS-6513).
    obligated_to_date = fields.Decimal(places=2, as_string=True, allow_none=True)
    # De-obligation-mod-only (OPS-6489 follow-up): null for every other record type.
    original_obligated_amount = fields.Decimal(places=2, as_string=True, allow_none=True)
    total_de_obligated_to_date = fields.Decimal(places=2, as_string=True, allow_none=True)
    contract_number = fields.String(allow_none=True)
    # The AWARD step's step-6 Modification # ("Base", "P00001"…) when the COR entered one;
    # otherwise "Base" for the initial award / the AgreementMod number (e.g. "Mod 1").
    modification_number = fields.String(allow_none=True)
    requisition_approval_date = fields.Date(allow_none=True)
    requisition_number = fields.String(allow_none=True)
    vendor_name = fields.String(allow_none=True)
    vendor_unique_entity_id = fields.String(allow_none=True)
    vendor_type = fields.Enum(VendorType, allow_none=True)
    purchase_order_number = fields.String(allow_none=True)
    task_order_number = fields.String(allow_none=True)
    # A contract mod's edits, collapsed to what changed, in the edit cards' shape
    # (ContractModificationEditSchema); empty for the initial award (OPS-6513).
    edits = fields.List(fields.Raw(), dump_default=list)
