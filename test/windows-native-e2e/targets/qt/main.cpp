// BeeDazzle Fixture Qt (Qt 6 Widgets): the same window as the Win32 fixture (../../README.md).
// objectName is each widget's automation id; the swatch is a plain QWidget child, so it shows the
// window's background.
#include <QApplication>
#include <QCheckBox>
#include <QLabel>
#include <QLineEdit>
#include <QPushButton>
#include <QWidget>

template <typename T>
static T *place(QWidget *parent, T *widget, const char *name, int x, int y, int w, int h) {
  widget->setParent(parent);
  widget->setObjectName(QString::fromLatin1(name));
  widget->setGeometry(x, y, w, h);
  return widget;
}

int main(int argc, char **argv) {
  QApplication app(argc, argv);
  QWidget window;
  window.setWindowTitle(QStringLiteral("BeeDazzle Fixture Qt"));
  window.setFixedSize(480, 360);
  auto label = place(&window, new QLabel(QStringLiteral("Fixture label")), "fixtureLabel", 16, 16, 300, 20);
  auto button = place(&window, new QPushButton(QStringLiteral("Fixture button")), "fixtureButton", 16, 44, 140, 28);
  place(&window, new QLineEdit(QStringLiteral("Fixture text")), "fixtureText", 16, 80, 300, 22);
  place(&window, new QCheckBox(QStringLiteral("Fixture check")), "fixtureCheck", 16, 110, 200, 22);
  place(&window, new QWidget(), "fixtureSwatch", 16, 144, 448, 200)->setAccessibleName(QStringLiteral("Fixture swatch"));
  int presses = 0;
  QObject::connect(button, &QPushButton::clicked, [&] { label->setText(QStringLiteral("Pressed %1").arg(++presses)); });
  window.show();
  return app.exec();
}
