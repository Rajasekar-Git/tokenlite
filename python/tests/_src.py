"""Lets the tests run from a checkout without installing: puts ../src first on the import path."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))
