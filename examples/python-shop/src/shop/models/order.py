from dataclasses import dataclass
# Deliberate violation: a model importing the API layer.
from shop.api import routes  # noqa: F401


@dataclass
class Order:
    id: str
