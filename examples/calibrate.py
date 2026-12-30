
import sys
import os
import json
import time
import argparse
sys.path.append(os.path.join(os.path.dirname(__file__), '..', 'src'))

from sc_servo import SCServo


def main():
    parser = argparse.ArgumentParser(description="Gimbal center/limit calibration")
    parser.add_argument("--port", "-p", type=str, default="COM3", help="Serial port (default: COM3)")
    args = parser.parse_args()

    print("=" * 60)
    print("  2-DOF Camera Gimbal Calibration")
    print("=" * 60)

    print(f"\nConnecting to {args.port}...")
    servo = SCServo(args.port)
    if not servo.connect():
        print("✗ Connection failed, check serial port!")
        return

    servo.enable_torque(1, False)
    servo.enable_torque(2, False)
    time.sleep(0.2)
    print("✓ Connected. Torque disabled - you can move the gimbal by hand.")

    print("\nStep 1/5: Move the gimbal to the position you consider CENTER.")
    input("  Then press Enter: ")
    pan_mid = servo.get_position(1)
    tilt_mid = servo.get_position(2)
    print(f"  center  pan = {pan_mid}  tilt = {tilt_mid}")

    print("\nStep 2/5: Move the PAN axis (left/right) fully to the LEFT.")
    input("  Then press Enter: ")
    pan_min = servo.get_position(1)
    print(f"  pan left limit = {pan_min}")

    print("\nStep 3/5: Move the PAN axis fully to the RIGHT.")
    input("  Then press Enter: ")
    pan_max = servo.get_position(1)
    print(f"  pan right limit = {pan_max}")

    print("\nStep 4/5: Move the TILT axis (up/down) fully UP.")
    input("  Then press Enter: ")
    tilt_min = servo.get_position(2)
    print(f"  tilt up limit = {tilt_min}")

    print("\nStep 5/5: Move the TILT axis fully DOWN.")
    input("  Then press Enter: ")
    tilt_max = servo.get_position(2)
    print(f"  tilt down limit = {tilt_max}")

    values = [pan_mid, tilt_mid, pan_min, pan_max, tilt_min, tilt_max]
    if any(v is None for v in values):
        print("\n✗ Some positions could not be read, no file written.")
        servo.disconnect()
        return
    if not (pan_min < pan_max and pan_min <= pan_mid <= pan_max):
        print(f"\n✗ Invalid PAN range: need left < right with center between them, got {pan_min} / {pan_mid} / {pan_max}")
        print("  (Is the pan axis mounted in the wrong direction?)")
        servo.disconnect()
        return
    if not (tilt_min < tilt_max and tilt_min <= tilt_mid <= tilt_max):
        print(f"\n✗ Invalid TILT range: need up < down with center between them, got {tilt_min} / {tilt_mid} / {tilt_max}")
        print("  (Is the tilt axis mounted in the wrong direction?)")
        servo.disconnect()
        return

    out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'calibration.json')
    data = {
        'version': 1,
        'calibrated_at': time.strftime('%Y-%m-%dT%H:%M:%S'),
        'pan': {'id': 1, 'min': pan_min, 'mid': pan_mid, 'max': pan_max},
        'tilt': {'id': 2, 'min': tilt_min, 'mid': tilt_mid, 'max': tilt_max},
    }
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    print("\n✓ Calibration saved:", os.path.abspath(out_path))
    print("  All programs will load it automatically from now on.")

    servo.enable_torque(1, True)
    servo.enable_torque(2, True)
    servo.set_position(1, pan_mid, 800)
    servo.set_position(2, tilt_mid, 800)
    time.sleep(1.0)
    print("✓ Gimbal moved to the calibrated center (torque enabled).")
    servo.disconnect()


if __name__ == "__main__":
    main()
