"""Load the cloud operations pack's collector the way its server.py does."""
import importlib.util
from pathlib import Path
import sys

PACK = Path(__file__).resolve().parents[1] / 'packs/cloud-costs'


def collector():
    name = 'cloud_costs_collector'
    if name not in sys.modules:
        folder = PACK / 'collector'
        spec = importlib.util.spec_from_file_location(name, folder / '__init__.py', submodule_search_locations=[str(folder)])
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]
