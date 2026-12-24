import pytest

from evals.scoring import cites_its_source, new_names, new_numbers, numbers

CANAL = "It had eleven locks, dug from 1731 to 1736. An outbreak of fever stopped the diggers."
STORM = "A storm broke the sea wall. Two hundred homes were lost near Overmere."
NOTES = f"{CANAL} {STORM}"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Two hundred homes and 11 locks", {200, 11}),
        ("forty-two, one hundred and five, three thousand", {42, 105, 3000}),
        ("one thousand two hundred", {1200}),
        ("one thousand seven hundred and twelve ships", {1712}),
        ("ten and five, twenty and thirty", {10, 5, 20, 30}),
        ("between one hundred and two hundred", {100, 200}),
        ("1,200 of 12", {1200, 12}),
        ("one, two and three", {1, 2, 3}),
        ("a hundred years", {100}),
        ("none", set()),
    ],
)
def test_numbers(text: str, expected: set[int]) -> None:
    assert numbers(text) == expected


def test_a_number_may_be_written_another_way() -> None:
    assert new_numbers("It had 11 locks and 200 homes were lost in 3 days", NOTES) == []
    assert new_numbers("It had twelve locks and opened in 1799", NOTES) == [12, 1799]


def test_made_up_names_are_found() -> None:
    assert new_names("The canal near Overmere had locks. Fever stopped it.", NOTES) == []
    assert new_names("It was dug by Duke Wellington in Paris", NOTES) == [
        "Duke",
        "Wellington",
        "Paris",
    ]


def test_a_paragraph_has_to_cite_what_it_is_about() -> None:
    passages = [CANAL, STORM]
    said = "The diggers caught a fever, and the outbreak stopped the work."
    assert cites_its_source(said, [CANAL], passages)
    assert cites_its_source(said, [CANAL, STORM], passages)
    assert not cites_its_source(said, [STORM], passages)
    assert not cites_its_source("Invented by somebody in France", [CANAL], passages)
