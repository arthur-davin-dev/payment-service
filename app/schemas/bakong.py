from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, RootModel, SecretStr

Identifier = Annotated[str, Field(min_length=1, max_length=255)]
IdentifierList = Annotated[list[Identifier], Field(min_length=1, max_length=50)]


class BakongEnvelope[T](BaseModel):
    responseCode: Literal[0, 1]
    responseMessage: str
    errorCode: int | None = None
    data: T | None = None


class TokenData(BaseModel):
    token: SecretStr = Field(min_length=1)


class DeeplinkData(BaseModel):
    shortLink: str = Field(min_length=1)


class Transfer(BaseModel):
    model_config = ConfigDict(extra="allow")

    toAccountId: str = Field(min_length=1)
    currency: str = Field(coerce_numbers_to_str=True)
    amount: Decimal = Field(gt=0, allow_inf_nan=False)


class Transaction(Transfer):
    hash: Identifier


class Md5Result(BaseModel):
    md5: Identifier
    status: Literal["SUCCESS", "NOT_FOUND", "FAILED", "STATIC_QR"]
    message: str | None = None
    data: Transaction | None = None


class HashResult(BaseModel):
    hash: Identifier
    status: Literal["SUCCESS", "NOT_FOUND", "FAILED"]
    message: str | None = None
    data: Transfer | None = None


TransactionResponse = BakongEnvelope[Transaction]
Md5ListResponse = BakongEnvelope[list[Md5Result]]
HashListResponse = BakongEnvelope[list[HashResult]]
EmptyResponse = BakongEnvelope[None]
DeeplinkResponse = BakongEnvelope[DeeplinkData]


class RenewTokenRequest(BaseModel):
    email: str = Field(min_length=1, max_length=30)


class SourceInfo(BaseModel):
    appIconUrl: str
    appName: str
    appDeepLinkCallback: str


class GenerateDeeplinkRequest(BaseModel):
    qr: str = Field(min_length=1)
    sourceInfo: SourceInfo | None = None


class Md5Request(BaseModel):
    md5: Identifier


class HashRequest(BaseModel):
    hash: Identifier


class ShortHashRequest(BaseModel):
    hash: str = Field(min_length=8, max_length=8)
    amount: float = Field(gt=0, allow_inf_nan=False)
    currency: Literal["USD", "KHR"]


class AccountRequest(BaseModel):
    accountId: Identifier


class InstructionReferenceRequest(BaseModel):
    instructionRef: str = Field(min_length=1, max_length=35)


class ExternalReferenceRequest(BaseModel):
    externalRef: str = Field(min_length=1, max_length=35)


class Md5ListRequest(RootModel[IdentifierList]):
    pass


class HashListRequest(RootModel[IdentifierList]):
    pass
