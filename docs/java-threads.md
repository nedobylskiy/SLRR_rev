# Java script threads

The installed game's `java.lang.Thread` source runs in SLRR-JVM. Its native `start()` schedules the target's Java `run()` method against the same JVM heap. A call to `wait()` suspends that execution until `notify()`; `sleep()` resumes it after the requested delay. The caller continues while the thread is suspended. `stop()` interrupts a pending `wait()`.

This is cooperative concurrency in the browser, not CPU parallelism. Java code that runs continuously without yielding can still block the browser. Native `suspend()` and `resume()` are intentionally left unimplemented until their behavior can be reproduced. Running script code on separate workers would require a shared JVM heap or message-based access to every game object.

The boot verification checks that `GameLogic` starts its time-refresher thread. A separate test checks that a Java caller proceeds while another Java execution waits, and that `notify()` resumes it.

Event handlers dispatched cooperatively (timers, input, notifications such as City's `car_add`/`car_rem` commands) take turns, as in the original engine, which ran one handler at a time. The next handler starts when the previous one returns or blocks in `wait()`/`sleep()` (a modal `Dialog.display()` waits this way, so input keeps flowing to the dialog). Without this, a handler paused at an await could see another handler change shared state mid-loop: City's timer iterating `opponentCars` while `car_rem` removed an element ended in `Missing Java field TrafficTracker.car`.

`GameType.addTimer(seconds, id)` schedules an `EVENT_TIME` callback through the same Java event queue used by input. The callback can schedule another timer. Restarting Java cancels timers and stops waiting script threads from the previous run. The optional `verify:java-boot -- --timer-smoke` check observes multiple game-time updates while the host event loop continues running.

`LoadingScreen.run()` also executes on the shared JVM. A host frame signal wakes its `Frontend.render.wait()` monitor every 50 ms. The Java `SoftTimer` and `Object.wait()`/`notifyAll()` methods control `userWait()` and `hide()`; restart cancels pending waits and sleeps. This keeps the browser event loop responsive during the loading screen.
