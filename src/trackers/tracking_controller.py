
import time
import collections


class TrackingController:
    def __init__(self, gimbal):
        self.gimbal = gimbal
        
        self.current_pan = gimbal.pan_mid
        self.current_tilt = gimbal.tilt_mid

        self.kp_pan = 0.10
        self.kp_tilt = 0.12
        self.kd_pan = 0.12
        self.kd_tilt = 0.15
        self.dead_zone = 20
        self.max_step_pan = 90
        self.max_step_tilt = 70
        
        self.img_width = 640
        self.img_height = 480
        
        self.pan_min = gimbal.pan_min
        self.pan_max = gimbal.pan_max
        self.tilt_min = gimbal.tilt_min
        self.tilt_max = gimbal.tilt_max
        
        self.last_move_time = 0
        self.min_move_interval = 0.06
        self.last_print_time = 0

        self.prev_err_x = None
        self.prev_err_y = None
        
        self.x_history = collections.deque(maxlen=3)
        self.y_history = collections.deque(maxlen=3)
    
    def set_image_size(self, width, height):
        self.img_width = width
        self.img_height = height
    
    def add_to_history(self, x, y):
        self.x_history.append(x)
        self.y_history.append(y)
    
    def get_smoothed(self):
        if not self.x_history:
            return None
        return (
            sum(self.x_history) // len(self.x_history), 
            sum(self.y_history) // len(self.y_history)
        )
    
    def clear_history(self):
        self.x_history.clear()
        self.y_history.clear()
        self.prev_err_x = None
        self.prev_err_y = None
    
    def calculate_move(self, target_x, target_y):
        cx = self.img_width // 2
        cy = self.img_height // 2
        
        err_x = target_x - cx
        err_y = target_y - cy

        d_err_x = 0 if self.prev_err_x is None else err_x - self.prev_err_x
        d_err_y = 0 if self.prev_err_y is None else err_y - self.prev_err_y
        self.prev_err_x = err_x
        self.prev_err_y = err_y
        
        if abs(err_x) < self.dead_zone and abs(err_y) < self.dead_zone:
            return (0, 0)
        
        delta_pan = int(self.kp_pan * err_x + self.kd_pan * d_err_x)
        delta_tilt = int(self.kp_tilt * err_y + self.kd_tilt * d_err_y)

        delta_pan = max(-self.max_step_pan, min(self.max_step_pan, delta_pan))
        delta_tilt = max(-self.max_step_tilt, min(self.max_step_tilt, delta_tilt))
        
        return (delta_pan, delta_tilt)
    
    def apply_move(self, delta_pan, delta_tilt):
        now = time.time()
        if now - self.last_move_time < self.min_move_interval:
            return
        
        new_pan = self.current_pan + delta_pan
        new_tilt = self.current_tilt + delta_tilt
        
        new_pan = max(self.pan_min, min(self.pan_max, new_pan))
        new_tilt = max(self.tilt_min, min(self.tilt_max, new_tilt))
        
        if new_pan != self.current_pan or new_tilt != self.current_tilt:
            print("Move gimbal: Pan", self.current_pan, "->", new_pan, "| Tilt", self.current_tilt, "->", new_tilt)
            t_pan = max(60, min(250, abs(new_pan - self.current_pan) * 3))
            t_tilt = max(60, min(250, abs(new_tilt - self.current_tilt) * 3))
            try:
                self.gimbal.pan_to(new_pan, time_ms=t_pan)
                self.gimbal.tilt_to(new_tilt, time_ms=t_tilt)
            except Exception as e:
                print("Gimbal move error:", str(e))
            self.current_pan = new_pan
            self.current_tilt = new_tilt
            self.last_move_time = now
    
    def update(self, target_x, target_y):
        now = time.time()
        self.add_to_history(target_x, target_y)
        smoothed = self.get_smoothed()
        
        if smoothed:
            sx, sy = smoothed
            cx = self.img_width // 2
            cy = self.img_height // 2
            err_x = sx - cx
            err_y = sy - cy
            
            if now - self.last_print_time > 0.3:
                print("Target: Raw(", target_x, target_y, ") Smoothed(", sx, sy, ") | Err(x:", err_x, "y:", err_y, ")")
                self.last_print_time = now
            
            delta_pan, delta_tilt = self.calculate_move(sx, sy)
            self.apply_move(delta_pan, delta_tilt)
    
    def return_to_center(self):
        self.clear_history()
        print("Returning gimbal to center...")
        try:
            self.gimbal.pan_to(self.gimbal.pan_mid, time_ms=600)
            self.gimbal.tilt_to(self.gimbal.tilt_mid, time_ms=600)
        except Exception as e:
            print("Return to center error:", str(e))
        self.current_pan = self.gimbal.pan_mid
        self.current_tilt = self.gimbal.tilt_mid
        time.sleep(0.4)
    
    def set_current_positions(self, pan, tilt):
        self.current_pan = pan
        self.current_tilt = tilt
