# Qt fixture for the kit tests (PySide6 for Qt 6, PyQt5 for Qt 5: BEEDAZZLE_QT=5). Same title and
# ids as win-testrig's fixtures.
import os
import sys

if os.environ.get('BEEDAZZLE_QT') == '5':
    from PyQt5.QtWidgets import QApplication, QCheckBox, QLabel, QLineEdit, QPushButton, QVBoxLayout, QWidget
else:
    from PySide6.QtWidgets import QApplication, QCheckBox, QLabel, QLineEdit, QPushButton, QVBoxLayout, QWidget

app = QApplication(sys.argv)
window = QWidget()
window.setObjectName('fixtureWindow')
window.setWindowTitle('BeeDazzle Fixture Qt' + (' 5' if os.environ.get('BEEDAZZLE_QT') == '5' else ''))
layout = QVBoxLayout(window)
label = QLabel('Fixture label'); label.setObjectName('fixtureLabel')
button = QPushButton('Fixture button'); button.setObjectName('fixtureButton')
text = QLineEdit('Fixture text'); text.setObjectName('fixtureText')
check = QCheckBox('Fixture check'); check.setObjectName('fixtureCheck')
swatch = QWidget(); swatch.setObjectName('fixtureSwatch'); swatch.setFixedSize(160, 100)
presses = [0]


def pressed():
    presses[0] += 1
    label.setText('Pressed %d' % presses[0])


button.clicked.connect(pressed)
for widget in (label, button, text, check, swatch):
    layout.addWidget(widget)
window.resize(440, 320)
window.move(80, 80)
window.show()
sys.exit(app.exec() if hasattr(app, 'exec') else app.exec_())
