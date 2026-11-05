# Example show - settings that differ from default_settings.py (see docs/SETTINGS.md)

OUTPUT_NAME = "Example"
FIRST_SCENE = 100
TEMPLATE_FILE = ""          # "" = blank QL5 file. For a real show: a file saved from your board, e.g. "board files/board.CLF"

# transmitter number = board channel. Ch 6 has a receiver but no column in the plot (a spare handheld).
RECEIVERS = [((1, 2, 3, 4), "Rack ULXD4Q", ["mic 1", "mic 2", "mic 3", "mic 4"], "Dante"),
             ((5, 6, 7), "QLXD4 rack", ["top", "middle", "bottom"], "Analog")]
OTHER_CHANNELS = {6: "Spare handheld (not in the plot)"}

# a show-specific title shortening, added to the defaults
TITLE_SHORTEN = TITLE_SHORTEN + [(r"^Reprise: ", "Rep ")]
